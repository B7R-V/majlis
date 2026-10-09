import { db } from '../../lib/db.js';
import { requireAuth } from '../../lib/auth.js';

export default async function handler(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const result = await db.execute({
      sql: 'SELECT id, username, picture, bio, role, verified, banned FROM users WHERE id = ?',
      args: [user.sub],
    });

    if (!result.rows.length) {
      return res.status(404).json({ ok: false, error: 'مش موجود' });
    }

    const u = result.rows[0];
    return res.status(200).json({
      ok: true,
      user: {
        id: u.id,
        username: u.username,
        picture: u.picture,
        bio: u.bio,
        role: u.role,
        verified: !!u.verified,
        banned: !!u.banned,
        isAdmin: u.role === 'admin' || u.role === 'owner',
      },
    });
  }

  if (req.method === 'POST') {
    const { bio, picture } = req.body || {};
    const newBio = typeof bio === 'string' ? bio.slice(0, 300) : null;
    const newPicture = typeof picture === 'string' ? picture.slice(0, 500) : null;

    if (newBio === null && newPicture === null) {
      return res.status(400).json({ ok: false, error: 'مفيش حاجة للتعديل' });
    }

    const sets = [];
    const args = [];
    if (newBio !== null) { sets.push('bio = ?'); args.push(newBio); }
    if (newPicture !== null) { sets.push('picture = ?'); args.push(newPicture); }
    args.push(user.sub);

    await db.execute({
      sql: `UPDATE users SET ${sets.join(', ')} WHERE id = ?`,
      args,
    });

    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}
