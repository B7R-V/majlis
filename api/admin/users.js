import { db } from '../../lib/db.js';
import { requireAdmin } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const admin = requireAdmin(req, res);
  if (!admin) return;

  const search = (req.query.q || '').trim().toLowerCase();
  const filter = req.query.filter || 'all';

  let sql = `SELECT id, username, email, picture, role, verified, banned, muted, created_at, last_seen
             FROM users`;
  const args = [];
  const where = [];

  if (search) {
    where.push('(LOWER(username) LIKE ? OR LOWER(email) LIKE ?)');
    args.push('%' + search + '%', '%' + search + '%');
  }

  if (filter === 'banned') where.push('banned = 1');
  else if (filter === 'verified') where.push('verified = 1');
  else if (filter === 'admins') where.push("(role = 'admin' OR role = 'owner')");

  if (where.length) sql += ' WHERE ' + where.join(' AND ');

  sql += ' ORDER BY created_at DESC LIMIT 200';

  const result = await db.execute({ sql, args });

  const users = result.rows.map(u => ({
    id: u.id,
    username: u.username,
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
    SELECT
      COUNT(*) as total,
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
}
