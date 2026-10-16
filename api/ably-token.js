import { getAbly } from '../lib/ably.js';
import { requireAuth } from '../lib/helpers.js';

export default async function handler(req, res) {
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
