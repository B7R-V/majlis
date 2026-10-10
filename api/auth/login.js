import jwt from 'jsonwebtoken';
import { db } from '../../lib/db.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ ok: false, error: 'املأ الحقول كلها' });
  }

  let admins = {};
  try {
    admins = JSON.parse(process.env.ADMIN_ACCOUNTS || '{}');
  } catch {
    return res.status(500).json({ ok: false, error: 'إعداد السيرفر غلط' });
  }

  const lower = email.toLowerCase();
  let account = null;
  let username = null;

  for (const [key, data] of Object.entries(admins)) {
    if (data.email && data.email.toLowerCase() === lower) {
      account = data;
      username = key;
      break;
    }
  }

  if (!account || account.password !== password) {
    return res.status(401).json({ ok: false, error: 'إيميل أو كلمة سر غلط' });
  }

  const role = account.role || 'admin';
  const userId = `admin:${username}`;
  const now = Date.now();

  try {
    const existing = await db.execute({
      sql: 'SELECT id FROM users WHERE id = ?',
      args: [userId],
    });

    if (existing.rows.length) {
      await db.execute({
        sql: 'UPDATE users SET last_seen = ?, role = ?, email = ? WHERE id = ?',
        args: [now, role, account.email, userId],
      });
    } else {
      await db.execute({
        sql: `INSERT INTO users (id, email, username, display_name, picture, bio, role, verified, banned, created_at, last_seen, username_changed_at, name_changed_at)
              VALUES (?, ?, ?, ?, '', ?, ?, 1, 0, ?, ?, ?, ?)`,
        args: [userId, account.email, username, username, 'حساب الإدارة', role, now, now, now, now],
      });
    }
  } catch (e) {
    console.error('admin insert error:', e.message);
  }

  const token = jwt.sign(
    {
      sub: userId,
      username,
      email: account.email,
      role,
      verified: true,
      isAdmin: true,
      picture: null,
    },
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
      bio: '',
      role,
      verified: true,
      isAdmin: true,
      banned: false,
    },
  });
                        }
