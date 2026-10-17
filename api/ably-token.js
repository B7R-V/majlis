import { getAbly } from '../lib/ably.js';
import { requireAuth } from '../lib/helpers.js';

function getAllowedOrigin(req) {
  const origin = req.headers.origin || '';
  const allowed = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (allowed.includes(origin)) return origin;
  return allowed[0] || 'https://majles.vercel.app';
}

function setCorsHeaders(req, res) {
  const origin = getAllowedOrigin(req);
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const user = requireAuth(req, res);
  if (!user) return;

  try {
    const ably = getAbly();

    const capability = {
      'majlis-chat': ['subscribe', 'publish'],
      'majlis-settings': ['subscribe'],
      [`user-${user.sub}`]: ['subscribe'],
    };

    const tokenRequest = await ably.auth.createTokenRequest({
      clientId: user.sub,
      capability: JSON.stringify(capability),
      ttl: 60 * 60 * 1000,
    });

    return res.status(200).json({ ok: true, tokenRequest });
  } catch (e) {
    console.error('Ably token error:', e.message);
    return res.status(500).json({ ok: false, error: 'Token error' });
  }
        }
