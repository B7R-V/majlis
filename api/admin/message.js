import { db } from '../../lib/db.js';
import { requireAdmin } from '../../lib/auth.js';

export default async function handler(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  if (req.method === 'GET') {
    const result = await db.execute(`
      SELECT m.id, m.content, m.created_at, m.is_deleted, m.user_id,
             u.username, u.picture
      FROM messages m
      LEFT JOIN users u ON u.id = m.user_id
      ORDER BY m.created_at DESC
      LIMIT 100
    `);

    const messages = result.rows.map(m => ({
      id: m.id,
      content: m.content,
      created_at: Number(m.created_at),
      is_deleted: !!m.is_deleted,
      user_id: m.user_id,
      username: m.username || 'مستخدم',
      picture: m.picture,
    }));

    return res.status(200).json({ ok: true, messages });
  }

  if (req.method === 'POST') {
    const { action } = req.body || {};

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

    return res.status(400).json({ ok: false, error: 'إجراء غير معروف' });
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}
