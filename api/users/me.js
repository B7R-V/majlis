import { db } from '../../lib/db.js';
import { requireAuth } from '../../lib/auth.js';

const DAY = 24 * 60 * 60 * 1000;
const USERNAME_COOLDOWN = 7 * DAY;
const NAME_COOLDOWN = 3 * DAY;

export default async function handler(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const r = await db.execute({
      sql: 'SELECT id, username, display_name, picture, cover, bio, role, verified, banned, username_changed_at, name_changed_at FROM users WHERE id = ?',
      args: [user.sub],
    });
    if (!r.rows.length) return res.status(404).json({ ok: false, error: 'مش موجود' });
    const u = r.rows[0];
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
        isAdmin: u.role === 'admin' || u.role === 'owner',
        username_changed_at: Number(u.username_changed_at || 0),
        name_changed_at: Number(u.name_changed_at || 0),
      },
    });
  }

  if (req.method === 'POST') {
    const { username, display_name, picture, cover, bio } = req.body || {};
    const now = Date.now();

    const me = await db.execute({
      sql: 'SELECT username, display_name, username_changed_at, name_changed_at FROM users WHERE id = ?',
      args: [user.sub],
    });
    if (!me.rows.length) return res.status(404).json({ ok: false, error: 'مش موجود' });
    const current = me.rows[0];

    const sets = [];
    const args = [];

    if (typeof username === 'string' && username.trim() && username.trim().toLowerCase() !== current.username) {
      const clean = username.trim().toLowerCase().replace(/\s+/g, '');
      if (!/^[a-z0-9_]{3,20}$/.test(clean)) {
        return res.status(400).json({ ok: false, error: 'اليوزر لازم 3-20 حرف إنجليزي أو رقم أو _' });
      }

      const sinceChange = now - Number(current.username_changed_at || 0);
      if (sinceChange < USERNAME_COOLDOWN) {
        const days = Math.ceil((USERNAME_COOLDOWN - sinceChange) / DAY);
        return res.status(400).json({ ok: false, error: `مش هتقدر تغيّر اليوزر غير بعد ${days} يوم` });
      }

      const taken = await db.execute({
        sql: 'SELECT id FROM users WHERE username = ? AND id != ?',
        args: [clean, user.sub],
      });
      if (taken.rows.length) {
        return res.status(400).json({ ok: false, error: 'اليوزر ده محجوز بالفعل' });
      }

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
          return res.status(400).json({ ok: false, error: `مش هتقدر تغيّر الاسم غير بعد ${days} يوم` });
        }
        sets.push('display_name = ?', 'name_changed_at = ?');
        args.push(cleanName, now);
      }
    }

    if (typeof picture === 'string') {
      sets.push('picture = ?');
      args.push(picture.slice(0, 500));
    }

    if (typeof cover === 'string') {
      sets.push('cover = ?');
      args.push(cover.slice(0, 500));
    }

    if (typeof bio === 'string') {
      sets.push('bio = ?');
      args.push(bio.slice(0, 300));
    }

    if (!sets.length) {
      return res.status(400).json({ ok: false, error: 'مفيش حاجة للتعديل' });
    }

    args.push(user.sub);
    await db.execute({
      sql: `UPDATE users SET ${sets.join(', ')} WHERE id = ?`,
      args,
    });

    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }
