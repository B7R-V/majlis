import { db } from '../lib/db.js';
import { requireAuth } from '../lib/auth.js';

export default async function handler(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') return handleGet(req, res, user);
  if (req.method === 'POST') return handlePost(req, res, user);
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleGet(req, res, user) {
  const after = parseInt(req.query.after || '0', 10);
  const limit = Math.min(parseInt(req.query.limit || '50', 10), 100);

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
           ORDER BY m.created_at ASC
           LIMIT ?`;
    args = [after, limit];
  } else {
    sql = `SELECT * FROM (
             SELECT m.id, m.content, m.reply_to, m.created_at, m.is_deleted,
                    m.user_id, u.username, u.display_name, u.picture, u.role, u.verified
             FROM messages m
             LEFT JOIN users u ON u.id = m.user_id
             ORDER BY m.created_at DESC
             LIMIT ?
           ) sub ORDER BY created_at ASC`;
    args = [limit];
  }

  const result = await db.execute({ sql, args });

  const messages = result.rows.map(row => ({
    id: row.id,
    user_id: row.user_id,
    username: row.username || 'مستخدم',
    display_name: row.display_name || row.username || 'مستخدم',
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
}

async function handlePost(req, res, user) {
  const { content, reply_to } = req.body || {};

  if (!content || typeof content !== 'string') {
    return res.status(400).json({ ok: false, error: 'محتوى الرسالة مطلوب' });
  }

  const trimmed = content.trim();
  if (!trimmed) return res.status(400).json({ ok: false, error: 'الرسالة فاضية' });
  if (trimmed.length > 2000) return res.status(400).json({ ok: false, error: 'الرسالة طويلة' });

  const userRow = await db.execute({
    sql: 'SELECT banned, muted FROM users WHERE id = ?',
    args: [user.sub],
  });
  if (userRow.rows.length) {
    if (userRow.rows[0].banned) return res.status(403).json({ ok: false, error: 'حسابك محظور' });
    if (userRow.rows[0].muted) return res.status(403).json({ ok: false, error: 'انت مكتوم' });
  }

  const setting = await db.execute({
    sql: 'SELECT value FROM settings WHERE key = ?',
    args: ['chat_open'],
  });
  const chatOpen = setting.rows[0]?.value === '1';

  if (!chatOpen && !user.isAdmin) {
    return res.status(403).json({ ok: false, error: 'الشات مغلق' });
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
    }
