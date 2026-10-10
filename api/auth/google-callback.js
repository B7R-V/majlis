import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { db } from '../../lib/db.js';

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

function loadAdmins() {
  try { return JSON.parse(process.env.ADMIN_ACCOUNTS || '{}'); } catch { return {}; }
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
  try {
    const { code, state, error } = req.query;
    if (error) return res.redirect(302, '/?error=auth_failed');
    if (!code) return res.redirect(302, '/?error=no_code');

    const cookies = parseCookies(req.headers.cookie);
    if (!cookies.oauth_state || cookies.oauth_state !== state) {
      return res.redirect(302, '/?error=invalid_state');
    }

    const redirectUri = `${baseUrl}/api/auth/google-callback`;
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

    if (!tokenRes.ok) return res.redirect(302, '/?error=token_exchange');

    const tokens = await tokenRes.json();
    const ticket = await googleClient.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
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
      if (user.banned) return res.redirect(302, '/?error=banned');

      const newRole = adminMatch ? adminMatch.role : user.role;
      const newVerified = adminMatch ? 1 : user.verified;
      await db.execute({
        sql: 'UPDATE users SET role = ?, verified = ?, last_seen = ? WHERE id = ?',
        args: [newRole, newVerified, Date.now(), user.id],
      });
      user.role = newRole;
      user.verified = newVerified;
    } else {
      const id = crypto.randomUUID();
      const username = (adminMatch ? adminMatch.username : (name || email.split('@')[0]))
        .toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 8) || 'user';
      const now = Date.now();
      const role = adminMatch ? adminMatch.role : 'user';
      const verified = adminMatch ? 1 : 0;

      await db.execute({
        sql: `INSERT INTO users (id, google_id, email, username, display_name, picture, bio, role, verified, banned, created_at, last_seen, username_changed_at, name_changed_at)
              VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, ?, ?, ?)`,
        args: [id, sub, email, username, name || username, picture || '', role, verified, now, now, now, now],
      });

      user = {
        id, google_id: sub, email, username,
        display_name: name || username,
        picture: picture || '', bio: '',
        role, verified, banned: 0,
        created_at: now, last_seen: now,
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
      display_name: user.display_name || user.username,
      picture: user.picture,
      cover: user.cover || '',
      bio: user.bio || '',
      role: user.role,
      verified: !!user.verified,
      isAdmin: user.role === 'admin' || user.role === 'owner',
      banned: !!user.banned,
    };

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>
localStorage.setItem('majlis_token', ${JSON.stringify(token)});
localStorage.setItem('majlis_user', ${JSON.stringify(JSON.stringify(userData))});
window.location.href = '/chat';
</script></body></html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Set-Cookie', 'oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    return res.status(200).send(html);
  } catch (err) {
    console.error('Callback error:', err.message);
    return res.redirect(302, '/?error=internal');
  }
}
