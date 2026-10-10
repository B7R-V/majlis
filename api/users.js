import { db } from '../lib/db.js';
import { requireAuth } from '../lib/auth.js';

export default async function handler(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  if (req.query.online === '1') {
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
  }

  const id = req.query.id;
  if (!id) return res.status(400).json({ ok: false, error: 'id مطلوب' });

  const result = await db.execute({
    sql: `SELECT id, username, display_name, picture, cover, bio, role, verified, banned, created_at
          FROM users WHERE id = ?`,
    args: [id],
  });

  if (!result.rows.length) return res.status(404).json({ ok: false, error: 'المستخدم مش موجود' });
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
        }
