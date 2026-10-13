import jwt from 'jsonwebtoken';

export function getUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return null;
  }
}

export function requireAuth(req, res) {
  const user = getUser(req);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Not authenticated' });
    return null;
  }
  return user;
}

export function requireAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (!user.isAdmin) {
    res.status(403).json({ ok: false, error: 'Forbidden' });
    return null;
  }
  return user;
}

export function parseCookies(header = '') {
  const out = {};
  header.split(';').forEach(p => {
    const [k, ...v] = p.trim().split('=');
    if (k) out[k] = decodeURIComponent(v.join('='));
  });
  return out;
}

export function loadAdmins() {
  try {
    return JSON.parse(process.env.ADMIN_ACCOUNTS || '{}');
  } catch {
    return {};
  }
}

export function findAdminByEmail(admins, email) {
  if (!email) return null;
  const lower = email.toLowerCase();
  for (const [username, data] of Object.entries(admins)) {
    if (data.email && data.email.toLowerCase() === lower) {
      return { username, role: data.role || 'admin' };
    }
  }
  return null;
}
