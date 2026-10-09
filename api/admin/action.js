import { db } from '../../lib/db.js';
import { requireAdmin } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const admin = requireAdmin(req, res);
  if (!admin) return;

  const { action, userId, value } = req.body || {};

  if (!action || !userId) {
    return res.status(400).json({ ok: false, error: 'بيانات ناقصة' });
  }

  if (userId === admin.sub) {
    return res.status(400).json({ ok: false, error: 'مش هتقدر تعدل نفسك' });
  }

  const target = await db.execute({
    sql: 'SELECT * FROM users WHERE id = ?',
    args: [userId],
  });

  if (!target.rows.length) {
    return res.status(404).json({ ok: false, error: 'المستخدم مش موجود' });
  }

  const t = target.rows[0];

  if (t.role === 'owner') {
    return res.status(403).json({ ok: false, error: 'مش هتقدر تعدل المالك' });
  }

  switch (action) {
    case 'ban': {
      const newVal = value ? 1 : 0;
      await db.execute({
        sql: 'UPDATE users SET banned = ? WHERE id = ?',
        args: [newVal, userId],
      });
      return res.status(200).json({ ok: true });
    }

    case 'mute': {
      const newVal = value ? 1 : 0;
      await db.execute({
        sql: 'UPDATE users SET muted = ? WHERE id = ?',
        args: [newVal, userId],
      });
      return res.status(200).json({ ok: true });
    }

    case 'verify': {
      if (admin.role !== 'owner') {
        return res.status(403).json({ ok: false, error: 'المالك بس' });
      }
      const newVal = value ? 1 : 0;
      await db.execute({
        sql: 'UPDATE users SET verified = ? WHERE id = ?',
        args: [newVal, userId],
      });
      return res.status(200).json({ ok: true });
    }

    case 'role': {
      if (admin.role !== 'owner') {
        return res.status(403).json({ ok: false, error: 'المالك بس' });
      }
      if (!['user', 'admin'].includes(value)) {
        return res.status(400).json({ ok: false, error: 'دور غير صالح' });
      }
      await db.execute({
        sql: 'UPDATE users SET role = ? WHERE id = ?',
        args: [value, userId],
      });
      return res.status(200).json({ ok: true });
    }

    default:
      return res.status(400).json({ ok: false, error: 'إجراء غير معروف' });
  }
}
