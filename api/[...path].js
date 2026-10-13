import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { db } from '../lib/db.js';

const DAY = 24 * 60 * 60 * 1000;
const USERNAME_COOLDOWN = 7 * DAY;
const NAME_COOLDOWN = 3 * DAY;

/* ============ Helpers ============ */

function getUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return null;
  }
}

function requireAuth(req, res) {
  const user = getUser(req);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Not authenticated' });
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (!user.isAdmin) {
    res.status(403).json({ ok: false, error: 'Forbidden' });
    return null;
  }
  return user;
}

function parseCookies(header = '') {
  const out = {};
  header.split(';').forEach(p => {
    const [k, ...v] = p.trim().split('=');
    if (k) out[k] = decodeURIComponent(v.join('='));
  });
  return out;
}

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

/* Robust user insert — handles missing columns gracefully */
async function upsertAdmin(userId, email, username, role) {
  const now = Date.now();

  try {
    const existing = await db.execute({
      sql: 'SELECT id, banned FROM users WHERE id = ?',
      args: [userId],
    });

    if (existing.rows.length) {
      // Update existing
      await db.execute({
        sql: 'UPDATE users SET last_seen = ?, role = ?, email = ?, verified = 1 WHERE id = ?',
        args: [now, role, email, userId],
      });
      if (existing.rows[0].banned) {
        throw new Error('BANNED');
      }
      return;
    }

    // Try full insert
    try {
      await db.execute({
        sql: `INSERT INTO users (id, email, username, display_name, picture, bio, role, verified, banned, muted, created_at, last_seen, username_changed_at, name_changed_at)
              VALUES (?, ?, ?, ?, '', 'Admin', ?, 1, 0, 0, ?, ?, ?, ?)`,
        args: [userId, email, username, username, role, now, now, now, now],
      });
    } catch (insertErr) {
      // Fallback: minimal insert (only guaranteed columns)
      console.error('Full insert failed, trying minimal:', insertErr.message);
      await db.execute({
        sql: `INSERT INTO users (id, email, username, role, verified, banned, created_at, last_seen)
              VALUES (?, ?, ?, ?, 1, 0, ?, ?)`,
        args: [userId, email, username, role, now, now],
      });
    }
  } catch (e) {
    if (e.message === 'BANNED') throw e;
    console.error('upsertAdmin error:', e.message);
    throw e;
  }
}

/* ============ AUTH: LOGIN ============ */

async function handleLogin(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ ok: false, error: 'Fill all fields' });

  const admins = loadAdmins();
  const lower = email.toLowerCase().trim();
  let account = null;
  let username = null;

  for (const [key, data] of Object.entries(admins)) {
    if (data.email && String(data.email).toLowerCase().trim() === lower) {
      account = data;
      username = key;
      break;
    }
  }

  if (!account || account.password !== password) {
    return res.status(401).json({ ok: false, error: 'Invalid email or password' });
  }

  const role = account.role || 'admin';
  const userId = `admin:${username}`;

  try {
    await upsertAdmin(userId, account.email, username, role);
  } catch (e) {
    if (e.message === 'BANNED') {
      return res.status(403).json({ ok: false, error: 'Account banned' });
    }
    return res.status(500).json({ ok: false, error: 'DB error: ' + e.message });
  }

  const token = jwt.sign(
    { sub: userId, username, email: account.email, role, verified: true, isAdmin: true, picture: null },
    process.env.JWT_SECRET,
    { expiresIn: '30d' }
  );

  return res.status(200).json({
    ok: true,
    token,
    user: {
      id: userId,
      username,
      display_name: username,
      email: account.email,
      picture: null,
      bio: 'Admin',
      role,
      verified: true,
      isAdmin: true,
      banned: false,
      muted: false,
    },
  });
}

/* ============ AUTH: GOOGLE START ============ */

function handleGoogleStart(req, res) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const baseUrl = process.env.SITE_URL || `https://${req.headers.host}`;
  const redirectUri = `${baseUrl}/api/auth/google-callback`;

  const state = crypto.randomBytes(16).toString('hex');

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    prompt: 'select_account',
    access_type: 'offline',
    state,
  });

  res.setHeader('Set-Cookie', `oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`);
  return res.redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

/* ============ AUTH: GOOGLE CALLBACK ============ */

async function handleGoogleCallback(req, res) {
  const baseUrl = process.env.SITE_URL || `https://${req.headers.host}`;
  const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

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

      try {
        await db.execute({
          sql: `INSERT INTO users (id, google_id, email, username, display_name, picture, bio, role, verified, banned, muted, created_at, last_seen, username_changed_at, name_changed_at)
                VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, 0, 0, ?, ?, ?, ?)`,
          args: [id, sub, email, username, name || username, picture || '', role, verified, now, now, now, now],
        });
      } catch (e) {
        // Fallback minimal
        await db.execute({
          sql: `INSERT INTO users (id, google_id, email, username, role, verified, banned, created_at, last_seen)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          args: [id, sub, email, username, role, verified, now, now],
        });
      }

      user = {
        id, google_id: sub, email, username,
        display_name: name || username,
        picture: picture || '', bio: '',
        role, verified, banned: 0, muted: 0,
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
      muted: !!user.muted,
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

/* ============ MESSAGES ============ */

async function handleMessages(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const after = parseInt(req.query.after || '0', 10);
    const limit = Math.min(parseInt(req.query.limit || '50', 10), 100);

    try {
      await db.execute({
        sql: 'UPDATE users SET last_seen = ? WHERE id = ?',
        args: [Date.now(), user.sub],
      });

      let sql, args;
      if (after > 0) {
        sql = `SELECT m.id, m.content, m.reply_to, m.created_at, m.is_deleted,
                      m.user_id, u.username, u.display_name, u.picture, u.role, u.verified
               FROM messages m
               LEFT JOIN users u ON u.id = m.user_id
               WHERE m.created_at > ?
               ORDER BY m.created_at ASC LIMIT ?`;
        args = [after, limit];
      } else {
        sql = `SELECT * FROM (
                 SELECT m.id, m.content, m.reply_to, m.created_at, m.is_deleted,
                        m.user_id, u.username, u.display_name, u.picture, u.role, u.verified
                 FROM messages m
                 LEFT JOIN users u ON u.id = m.user_id
                 ORDER BY m.created_at DESC LIMIT ?
               ) sub ORDER BY created_at ASC`;
        args = [limit];
      }

      const result = await db.execute({ sql, args });
      const messages = result.rows.map(row => ({
        id: row.id,
        user_id: row.user_id,
        username: row.username || 'User',
        display_name: row.display_name || row.username || 'User',
        picture: row.picture || null,
        role: row.role || 'user',
        verified: !!row.verified,
        content: row.is_deleted ? null : row.content,
        reply_to: row.reply_to || null,
        is_deleted: !!row.is_deleted,
        created_at: Number(row.created_at),
      }));

      const setting = await db.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: ['chat_open'],
      });

      return res.status(200).json({
        ok: true,
        messages,
        chat_open: setting.rows[0]?.value === '1',
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  if (req.method === 'POST') {
    const { content, reply_to } = req.body || {};
    if (!content || typeof content !== 'string') {
      return res.status(400).json({ ok: false, error: 'Content required' });
    }
    const trimmed = content.trim();
    if (!trimmed) return res.status(400).json({ ok: false, error: 'Empty message' });
    if (trimmed.length > 2000) return res.status(400).json({ ok: false, error: 'Too long' });

    try {
      const userRow = await db.execute({
        sql: 'SELECT banned, muted FROM users WHERE id = ?',
        args: [user.sub],
      });

      if (!userRow.rows.length) {
        return res.status(404).json({ ok: false, error: 'User not found in DB. Please logout and login again.' });
      }

      if (userRow.rows[0].banned) return res.status(403).json({ ok: false, error: 'You are banned' });
      if (userRow.rows[0].muted) return res.status(403).json({ ok: false, error: 'You are muted' });

      const setting = await db.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: ['chat_open'],
      });
      const chatOpen = setting.rows[0]?.value === '1';
      if (!chatOpen && !user.isAdmin) {
        return res.status(403).json({ ok: false, error: 'Chat is closed' });
      }

      const id = crypto.randomUUID();
      const now = Date.now();

      await db.execute({
        sql: `INSERT INTO messages (id, user_id, content, reply_to, is_deleted, created_at)
              VALUES (?, ?, ?, ?, 0, ?)`,
        args: [id, user.sub, trimmed, reply_to || null, now],
      });

      const u = await db.execute({
        sql: 'SELECT username, display_name, picture, role, verified FROM users WHERE id = ?',
        args: [user.sub],
      });
      const uInfo = u.rows[0] || {
        username: user.username,
        display_name: user.username,
        picture: null,
        role: user.role,
        verified: 0,
      };

      return res.status(200).json({
        ok: true,
        message: {
          id,
          user_id: user.sub,
          username: uInfo.username,
          display_name: uInfo.display_name || uInfo.username,
          picture: uInfo.picture,
          role: uInfo.role,
          verified: !!uInfo.verified,
          content: trimmed,
          reply_to: reply_to || null,
          is_deleted: false,
          created_at: now,
        },
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  if (req.method === 'DELETE') {
    const id = req.query.id;
    if (!id) return res.status(400).json({ ok: false, error: 'id required' });

    try {
      const msg = await db.execute({
        sql: 'SELECT user_id FROM messages WHERE id = ?',
        args: [id],
      });
      if (!msg.rows.length) return res.status(404).json({ ok: false, error: 'Not found' });

      const isOwner = msg.rows[0].user_id === user.sub;
      if (!isOwner && !user.isAdmin) return res.status(403).json({ ok: false, error: 'Forbidden' });

      await db.execute({
        sql: 'UPDATE messages SET is_deleted = 1, content = ? WHERE id = ?',
        args: ['', id],
      });

      return res.status(200).json({ ok: true });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

/* ============ USERS ============ */

async function handleUsers(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  if (req.query.online === '1') {
    try {
      const cutoff = Date.now() - 60000;
      const result = await db.execute({
        sql: `SELECT id, username, display_name, picture, role, verified
              FROM users WHERE last_seen > ? AND banned = 0
              ORDER BY last_seen DESC LIMIT 50`,
        args: [cutoff],
      });
      return res.status(200).json({
        ok: true,
        users: result.rows.map(r => ({
          id: r.id,
          username: r.username,
          display_name: r.display_name || r.username,
          picture: r.picture,
          role: r.role,
          verified: !!r.verified,
        })),
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  const id = req.query.id;
  if (!id) return res.status(400).json({ ok: false, error: 'id required' });

  try {
    const result = await db.execute({
      sql: `SELECT id, username, display_name, picture, cover, bio, role, verified, banned, created_at
            FROM users WHERE id = ?`,
      args: [id],
    });

    if (!result.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
    const u = result.rows[0];
    return res.status(200).json({
      ok: true,
      user: {
        id: u.id,
        username: u.username,
        display_name: u.display_name || u.username,
        picture: u.picture,
        cover: u.cover || '',
        bio: u.bio,
        role: u.role,
        verified: !!u.verified,
        banned: !!u.banned,
        created_at: Number(u.created_at),
      },
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}

/* ============ USERS: ME ============ */

async function handleMe(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    try {
      const r = await db.execute({
        sql: 'SELECT id, username, display_name, picture, cover, bio, role, verified, banned, muted, username_changed_at, name_changed_at FROM users WHERE id = ?',
        args: [user.sub],
      });
      if (!r.rows.length) {
        return res.status(404).json({ ok: false, error: 'User not found. Please logout and login again.' });
      }

      const u = r.rows[0];
      return res.status(200).json({
        ok: true,
        user: {
          id: u.id,
          username: u.username,
          display_name: u.display_name || u.username,
          picture: u.picture || '',
          cover: u.cover || '',
          bio: u.bio || '',
          role: u.role,
          verified: !!u.verified,
          banned: !!u.banned,
          muted: !!u.muted,
          isAdmin: u.role === 'admin' || u.role === 'owner',
          username_changed_at: Number(u.username_changed_at || 0),
          name_changed_at: Number(u.name_changed_at || 0),
        },
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  if (req.method === 'POST') {
    const { username, display_name, picture, cover, bio } = req.body || {};
    const now = Date.now();

    try {
      const me = await db.execute({
        sql: 'SELECT username, display_name, username_changed_at, name_changed_at FROM users WHERE id = ?',
        args: [user.sub],
      });
      if (!me.rows.length) return res.status(404).json({ ok: false, error: 'Not found' });
      const current = me.rows[0];

      const sets = [];
      const args = [];

      if (typeof username === 'string' && username.trim() && username.trim().toLowerCase() !== current.username) {
        const clean = username.trim().toLowerCase().replace(/\s+/g, '');
        if (!/^[a-z0-9_]{3,8}$/.test(clean)) {
          return res.status(400).json({ ok: false, error: 'Username: 3-8 chars, a-z 0-9 _' });
        }
        const sinceChange = now - Number(current.username_changed_at || 0);
        if (sinceChange < USERNAME_COOLDOWN) {
          const days = Math.ceil((USERNAME_COOLDOWN - sinceChange) / DAY);
          return res.status(400).json({ ok: false, error: `Username locked ${days} day(s)` });
        }
        const taken = await db.execute({
          sql: 'SELECT id FROM users WHERE username = ? AND id != ?',
          args: [clean, user.sub],
        });
        if (taken.rows.length) return res.status(400).json({ ok: false, error: 'Username taken' });
        sets.push('username = ?', 'username_changed_at = ?');
        args.push(clean, now);
      }

      if (typeof display_name === 'string' && display_name.trim()) {
        const cleanName = display_name.trim().slice(0, 30);
        const oldName = current.display_name || '';
        if (cleanName !== oldName) {
          const sinceChange = now - Number(current.name_changed_at || 0);
          if (sinceChange < NAME_COOLDOWN) {
            const days = Math.ceil((NAME_COOLDOWN - sinceChange) / DAY);
            return res.status(400).json({ ok: false, error: `Name locked ${days} day(s)` });
          }
          sets.push('display_name = ?', 'name_changed_at = ?');
          args.push(cleanName, now);
        }
      }

      if (typeof picture === 'string') {
        if (picture.length > 200000) return res.status(400).json({ ok: false, error: 'Picture too large' });
        sets.push('picture = ?');
        args.push(picture);
      }

      if (typeof cover === 'string') {
        if (cover.length > 500000) return res.status(400).json({ ok: false, error: 'Cover too large' });
        sets.push('cover = ?');
        args.push(cover);
      }

      if (typeof bio === 'string') {
        sets.push('bio = ?');
        args.push(bio.slice(0, 300));
      }

      if (!sets.length) return res.status(400).json({ ok: false, error: 'Nothing to update' });

      args.push(user.sub);
      await db.execute({
        sql: `UPDATE users SET ${sets.join(', ')} WHERE id = ?`,
        args,
      });

      return res.status(200).json({ ok: true });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

/* ============ ADMIN ============ */

async function handleAdminUsers(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const admin = requireAdmin(req, res);
  if (!admin) return;

  try {
    const result = await db.execute(
      `SELECT id, username, display_name, email, picture, role, verified, banned, muted, created_at, last_seen
       FROM users ORDER BY created_at DESC LIMIT 200`
    );

    const users = result.rows.map(u => ({
      id: u.id,
      username: u.username,
      display_name: u.display_name || u.username,
      email: u.email,
      picture: u.picture,
      role: u.role,
      verified: !!u.verified,
      banned: !!u.banned,
      muted: !!u.muted,
      created_at: Number(u.created_at),
      last_seen: Number(u.last_seen),
    }));

    const stats = await db.execute(`
      SELECT COUNT(*) as total,
        SUM(CASE WHEN banned = 1 THEN 1 ELSE 0 END) as banned,
        SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) as verified,
        SUM(CASE WHEN role IN ('admin','owner') THEN 1 ELSE 0 END) as admins
      FROM users
    `);

    const msgStats = await db.execute(`
      SELECT COUNT(*) as total, SUM(CASE WHEN is_deleted = 1 THEN 1 ELSE 0 END) as deleted
      FROM messages
    `);

    const chatSetting = await db.execute({
      sql: 'SELECT value FROM settings WHERE key = ?',
      args: ['chat_open'],
    });

    return res.status(200).json({
      ok: true,
      users,
      stats: {
        users: Number(stats.rows[0]?.total || 0),
        banned: Number(stats.rows[0]?.banned || 0),
        verified: Number(stats.rows[0]?.verified || 0),
        admins: Number(stats.rows[0]?.admins || 0),
        messages: Number(msgStats.rows[0]?.total || 0),
        deletedMessages: Number(msgStats.rows[0]?.deleted || 0),
        chatOpen: chatSetting.rows[0]?.value === '1',
      },
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}

async function handleAdminMessages(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  if (req.method === 'GET') {
    try {
      const result = await db.execute(`
        SELECT m.id, m.content, m.created_at, m.is_deleted, m.user_id,
               u.username, u.display_name, u.picture
        FROM messages m
        LEFT JOIN users u ON u.id = m.user_id
        ORDER BY m.created_at DESC LIMIT 100
      `);

      const messages = result.rows.map(m => ({
        id: m.id,
        content: m.content,
        created_at: Number(m.created_at),
        is_deleted: !!m.is_deleted,
        user_id: m.user_id,
        username: m.display_name || m.username || 'User',
        picture: m.picture,
      }));

      return res.status(200).json({ ok: true, messages });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  if (req.method === 'POST') {
    const { action } = req.body || {};

    try {
      if (action === 'toggle_chat') {
        const current = await db.execute({
          sql: 'SELECT value FROM settings WHERE key = ?',
          args: ['chat_open'],
        });
        const newVal = current.rows[0]?.value === '1' ? '0' : '1';
        await db.execute({
          sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?',
          args: ['chat_open', newVal, newVal],
        });
        return res.status(200).json({ ok: true, chatOpen: newVal === '1' });
      }

      if (action === 'clear_deleted') {
        await db.execute('DELETE FROM messages WHERE is_deleted = 1');
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ ok: false, error: 'Unknown action' });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleAdminAction(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  const admin = requireAdmin(req, res);
  if (!admin) return;

  const { action, userId, value } = req.body || {};
  if (!action || !userId) return res.status(400).json({ ok: false, error: 'Missing fields' });
  if (userId === admin.sub) return res.status(400).json({ ok: false, error: 'Cannot edit yourself' });

  try {
    const target = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] });
    if (!target.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });

    const t = target.rows[0];
    if (t.role === 'owner') return res.status(403).json({ ok: false, error: 'Cannot edit owner' });

    switch (action) {
      case 'ban':
        await db.execute({ sql: 'UPDATE users SET banned = ? WHERE id = ?', args: [value ? 1 : 0, userId] });
        return res.status(200).json({ ok: true });
      case 'mute':
        await db.execute({ sql: 'UPDATE users SET muted = ? WHERE id = ?', args: [value ? 1 : 0, userId] });
        return res.status(200).json({ ok: true });
      case 'verify':
        if (admin.role !== 'owner') return res.status(403).json({ ok: false, error: 'Owner only' });
        await db.execute({ sql: 'UPDATE users SET verified = ? WHERE id = ?', args: [value ? 1 : 0, userId] });
        return res.status(200).json({ ok: true });
      case 'role':
        if (admin.role !== 'owner') return res.status(403).json({ ok: false, error: 'Owner only' });
        if (!['user', 'admin'].includes(value)) return res.status(400).json({ ok: false, error: 'Invalid role' });
        await db.execute({ sql: 'UPDATE users SET role = ? WHERE id = ?', args: [value, userId] });
        return res.status(200).json({ ok: true });
      default:
        return res.status(400).json({ ok: false, error: 'Unknown action' });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}

/* ============ ROUTER ============ */

export default async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  let route = pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');

  if (req.query && req.query.path) {
    const pathArr = req.query.path;
    const fromPath = Array.isArray(pathArr) ? pathArr.join('/') : String(pathArr);
    if (fromPath) route = fromPath;
  }

  if (!req.query) req.query = {};
  for (const [key, val] of url.searchParams.entries()) {
    if (!(key in req.query)) req.query[key] = val;
  }

  if (route === 'auth/login') return handleLogin(req, res);
  if (route === 'auth/google-start') return handleGoogleStart(req, res);
  if (route === 'auth/google-callback') return handleGoogleCallback(req, res);

  if (route === 'messages') return handleMessages(req, res);

  if (route === 'users') return handleUsers(req, res);
  if (route === 'users/me') return handleMe(req, res);

  if (route === 'admin/users') return handleAdminUsers(req, res);
  if (route === 'admin/messages') return handleAdminMessages(req, res);
  if (route === 'admin/action') return handleAdminAction(req, res);

  return res.status(404).json({ ok: false, error: 'Route not found: ' + route });
                    }
