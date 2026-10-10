import { getUser } from '../lib/auth.js';

export default function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const user = getUser(req);

  if (!user || !user.isAdmin) {
    return res.status(403).json({ ok: false, error: 'Forbidden' });
  }

  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';

  if (!token) {
    return res.status(403).json({ ok: false, error: 'Forbidden' });
  }

  const isSecure = req.headers.host && !req.headers.host.includes('localhost');

  res.setHeader('Set-Cookie',
    `admin_access=${encodeURIComponent(token)}; HttpOnly; ${isSecure ? 'Secure; ' : ''}SameSite=Strict; Path=/; Max-Age=3600`
  );

  return res.status(200).json({ ok: true });
                                 }
