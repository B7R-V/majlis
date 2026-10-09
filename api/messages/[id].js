import { db } from '../../lib/db.js';
import { requireAuth } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'DELETE') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const user = requireAuth(req, res);
  if (!user) return;

  const { id } = req.query;
  if (!id) return res.status(400).json({ ok: false, error: 'id مطلوب' });

  const msg = await db.execute({
    sql: 'SELECT user_id FROM messages WHERE id = ?',
    args: [id],
  });

  if (!msg.rows.length) {
    return res.status(404).json({ ok: false, error: 'الرسالة مش موجودة' });
  }

  const isOwner = msg.rows[0].user_id === user.sub;
  if (!isOwner && !user.isAdmin) {
    return res.status(403).json({ ok: false, error: 'مش مصرح' });
  }

  await db.execute({
    sql: 'UPDATE messages SET is_deleted = 1, content = ? WHERE id = ?',
    args: ['', id],
  });

  return res.status(200).json({ ok: true });
}
