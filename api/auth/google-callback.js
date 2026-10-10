import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { db } from '../../lib/db.js';

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

function loadAdmins() {
  try {
    return JSON.parse(process.env.ADMIN_ACCOUNTS || '{}');
  } catch {
    return {};
  }
}

function findAdminByEmail(admins, email) {
  if (!email) return null;
  const lower = email.toLowerCase();
  for (const [username, data] of Object.entries(admins)) {
    if (data.email && data.email.toLowerCase() === lower) {
      return { username, role: data.role || 'admin' };
    }
  }
  return null;
}

function parseCookies(header = '') {
  const out = {};
  header.split(';').forEach(p => {
    const [k, ...v] = p.trim().split('=');
    if (k) out[k] = decodeURIComponent(v.join('='));
  });
  return out;
}

export default async function handler(req, res) {
  const baseUrl = process.env.SITE_URL || `https://${req.headers.host}`;

  console.log('=== CALLBACK START ===');
  console.log('baseUrl:', baseUrl);
  console.log('GOOGLE_CLIENT_ID set:', !!process.env.GOOGLE_CLIENT_ID);
  console.log('GOOGLE_CLIENT_SECRET set:', !!process.env.GOOGLE_CLIENT_SECRET);
  console.log('GOOGLE_CLIENT_SECRET length:', (process.env.GOOGLE_CLIENT_SECRET || '').length);
  console.log('JWT_SECRET set:', !!process.env.JWT_SECRET);
  console.log('SITE_URL:', process.env.SITE_URL);

  try {
    const { code, state, error } = req.query;

    if (error) {
      console.log('OAuth error from Google:', error);
      return res.redirect(302, '/?error=auth_failed');
    }

    if (!code) {
      console.log('No code in query');
      return res.redirect(302, '/?error=no_code');
    }

    const cookies = parseCookies(req.headers.cookie);
    if (!cookies.oauth_state || cookies.oauth_state !== state) {
      console.log('State mismatch');
      return res.redirect(302, '/?error=invalid_state');
    }

    const redirectUri = `${baseUrl}/api/auth/google-callback`;
    console.log('redirectUri:', redirectUri);

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const tokenText = await tokenRes.text();
    console.log('Token exchange status:', tokenRes.status);
    console.log('Token exchange body:', tokenText);

    if (!tokenRes.ok) {
      return res.redirect(302, '/?error=token_exchange');
    }

    const tokens = JSON.parse(tokenText);
    const idToken = tokens.id_token;

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
      console.log('Verified email:', payload.email);
    } catch (verifyErr) {
      console.log('verifyIdToken failed:', verifyErr.message);
      return res.redirect(302, '/?error=verify_failed');
    }

    const { sub, email, name, picture } = payload;

    const admins = loadAdmins();
    const adminMatch = findAdminByEmail(admins, email);

    let user;
    const existing = await db.execute({
      sql: 'SELECT * FROM users WHERE google_id = ? OR email = ?',
      args: [sub, email],
    });

    if (existing.rows.length) {
      user = existing.rows[0];
      if (user.banned) {
        return res.redirect(302, '/?error=banned');
      }

      const newRole = adminMatch ? adminMatch.role : user.role;
      const newVerified = adminMatch ? 1 : user.verified;

      if (newRole !== user.role || newVerified !== user.verified) {
        await db.execute({
          sql: 'UPDATE users SET role = ?, verified = ?, last_seen = ? WHERE id = ?',
          args: [newRole, newVerified, Date.now(), user.id],
        });
        user.role = newRole;
        user.verified = newVerified;
      } else {
        await db.execute({
          sql: 'UPDATE users SET last_seen = ? WHERE id = ?',
          args: [Date.now(), user.id],
        });
      }
    } else {
      const id = crypto.randomUUID();
      const username = adminMatch ? adminMatch.username : (name || email.split('@')[0]);
      const now = Date.now();
      const role = adminMatch ? adminMatch.role : 'user';
      const verified = adminMatch ? 1 : 0;

      await db.execute({
        sql: `INSERT INTO users (id, google_id, email, username, picture, bio, role, verified, banned, created_at, last_seen)
              VALUES (?, ?, ?, ?, ?, '', ?, ?, 0, ?, ?)`,
        args: [id, sub, email, username, picture || '', role, verified, now, now],
      });

      user = {
        id,
        google_id: sub,
        email,
        username,
        picture: picture || '',
        bio: '',
        role,
        verified,
        banned: 0,
        created_at: now,
        last_seen: now,
      };
    }

    const token = jwt.sign(
      {
        sub: user.id,
        username: user.username,
        role: user.role,
        verified: !!user.verified,
        isAdmin: user.role === 'admin' || user.role === 'owner',
      },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    const userData = {
      id: user.id,
      username: user.username,
      picture: user.picture,
      bio: user.bio || '',
      role: user.role,
      verified: !!user.verified,
      isAdmin: user.role === 'admin' || user.role === 'owner',
      banned: !!user.banned,
    };

    const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head><body>
<script>
localStorage.setItem('majlis_token', ${JSON.stringify(token)});
localStorage.setItem('majlis_user', ${JSON.stringify(JSON.stringify(userData))});
window.location.href = '/chat.html';
</script>
</body></html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Set-Cookie', 'oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    console.log('=== SUCCESS ===');
    return res.status(200).send(html);

  } catch (err) {
    console.log('=== CATCH ===');
    console.log('name:', err.name);
    console.log('message:', err.message);
    console.log('stack:', err.stack);
    return res.redirect(302, '/?error=internal');
  }
                }
