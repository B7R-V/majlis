import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { db } from '../lib/db.js';
import { publishUserEvent, publishChatToggle } from '../lib/ably.js';
import {
  getUser, requireAuth, requireAdmin, parseCookies, loadAdmins, findAdminByEmail,
} from '../lib/helpers.js';

const DAY = 24 * 60 * 60 * 1000;

/* ============ STORE ITEMS ============ */
const STORE_ITEMS = {
  'king': { type: 'badge', name: 'King', price: 500, icon: '👑' },
  'rich': { type: 'badge', name: 'Rich', price: 1000, icon: '💎' },
  'gold': { type: 'name_color', name: 'gold', price: 300, desc: 'اسم ذهبي' },
  'rgb': { type: 'name_color', name: 'rgb', price: 800, desc: 'اسم متحرك' },
  'neon': { type: 'avatar_frame', name: 'neon', price: 600, desc: 'برواز نيون' }
};

/* ============ CORS ============ */
function getAllowedOrigin(req) {
  const origin = req.headers.origin || '';
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (allowed.includes(origin)) return origin;
  return allowed[0] || 'https://majles.vercel.app';
}
function setCorsHeaders(req, res) {
  const origin = getAllowedOrigin(req);
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

/* ============ AUTH: LOGIN ============ */
async function handleLogin(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const { email, password, turnstileToken } = req.body || {};
  if (!email || !password) return res.status(400).json({ ok: false, error: 'Fill all fields' });

  // 1. التحقق من Turnstile
  if (!turnstileToken) {
    return res.status(400).json({ ok: false, error: 'التحقق الأمني مطلوب' });
  }

  try {
    const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: process.env.TURNSTILE_SECRET_KEY || '0x4AAAAAAFzZAmqI_IK7QAPxH4K43a6WClk',
        response: turnstileToken,
      }),
    });
    const verifyData = await verifyRes.json();

    if (!verifyData.success) {
      return res.status(403).json({ ok: false, error: 'فشل التحقق الأمني، جرب تاني' });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'خطأ في التحقق من الحماية' });
  }

  // 2. التحقق من البيانات
  const admins = loadAdmins();
  const lower = email.toLowerCase().trim();
  let account = null, username = null;
  for (const [key, data] of Object.entries(admins)) {
    if (data.email && String(data.email).toLowerCase().trim() === lower) { account = data; username = key; break; }
  }
  if (!account || account.password !== password) return res.status(401).json({ ok: false, error: 'Invalid email or password' });
  
  const role = account.role || 'admin';
  const userId = `admin:${username}`;
  const now = Date.now();
  try {
    const existing = await db.execute({ sql: 'SELECT id, banned FROM users WHERE id = ?', args: [userId] });
    if (existing.rows.length) {
      if (existing.rows[0].banned) return res.status(403).json({ ok: false, error: 'Account banned' });
      await db.execute({ sql: 'UPDATE users SET last_seen = ?, role = ?, email = ?, verified = 1 WHERE id = ?', args: [now, role, account.email, userId] });
    } else {
      await db.execute({
        sql: `INSERT INTO users (id, email, username, display_name, picture, bio, role, verified, banned, muted, created_at, last_seen, username_changed_at, name_changed_at, points)
              VALUES (?, ?, ?, ?, '', 'Admin', ?, 1, 0, 0, ?, ?, 0, 0, 0)`,
        args: [userId, account.email, username, username, role, now, now],
      });
    }
  } catch (e) { return res.status(500).json({ ok: false, error: 'DB error: ' + e.message }); }
  
  const token = jwt.sign({ sub: userId, username, email: account.email, role, verified: true, isAdmin: true, picture: null }, process.env.JWT_SECRET, { expiresIn: '30d' });
  
  return res.status(200).json({
    ok: true, token,
    user: { id: userId, username, display_name: username, email: account.email, picture: null, cover: '', bio: 'Admin', role, verified: true, isAdmin: true, banned: false, muted: false, points: 0, badges: '[]', name_color: '', avatar_frame: '' },
  });
}

/* ============ AUTH: GOOGLE ============ */
function handleGoogleStart(req, res) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const baseUrl = process.env.SITE_URL || `https://${req.headers.host}`;
  const redirectUri = `${baseUrl}/api/auth/google-callback`;
  const state = crypto.randomBytes(16).toString('hex');
  const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', prompt: 'select_account', access_type: 'offline', state });
  res.setHeader('Set-Cookie', `oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`);
  return res.redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

async function handleGoogleCallback(req, res) {
  const baseUrl = process.env.SITE_URL || `https://${req.headers.host}`;
  const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
  try {
    const { code, state, error } = req.query;
    if (error) return res.redirect(302, '/?error=auth_failed');
    if (!code) return res.redirect(302, '/?error=no_code');
    const cookies = parseCookies(req.headers.cookie);
    if (!cookies.oauth_state || cookies.oauth_state !== state) return res.redirect(302, '/?error=invalid_state');
    const redirectUri = `${baseUrl}/api/auth/google-callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
    });
    if (!tokenRes.ok) return res.redirect(302, '/?error=token_exchange');
    const tokens = await tokenRes.json();
    const ticket = await googleClient.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    const { sub, email, name, picture } = payload;
    const admins = loadAdmins();
    const adminMatch = findAdminByEmail(admins, email);
    let user;
    const existing = await db.execute({ sql: 'SELECT * FROM users WHERE google_id = ? OR email = ?', args: [sub, email] });
    if (existing.rows.length) {
      user = existing.rows[0];
      if (user.banned) return res.redirect(302, '/?error=banned');
      const newRole = adminMatch ? adminMatch.role : user.role;
      const newVerified = adminMatch ? 1 : user.verified;
      await db.execute({ sql: 'UPDATE users SET role = ?, verified = ?, last_seen = ? WHERE id = ?', args: [newRole, newVerified, Date.now(), user.id] });
      user.role = newRole; user.verified = newVerified;
    } else {
      const id = crypto.randomUUID();
      let username = (adminMatch ? adminMatch.username : (name || email.split('@')[0])).toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 8);
      if (!username) username = 'user';
      const check = await db.execute({ sql: 'SELECT id FROM users WHERE username = ?', args: [username] });
      if (check.rows.length) username = username.slice(0, 6) + Math.floor(Math.random() * 100);
      const now = Date.now();
      const role = adminMatch ? adminMatch.role : 'user';
      const verified = adminMatch ? 1 : 0;
      await db.execute({
        sql: `INSERT INTO users (id, google_id, email, username, display_name, picture, bio, role, verified, banned, muted, created_at, last_seen, username_changed_at, name_changed_at, points)
              VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, 0, 0, ?, ?, 0, 0, 0)`,
        args: [id, sub, email, username, name || username, picture || '', role, verified, now, now],
      });
      user = { id, google_id: sub, email, username, display_name: name || username, picture: picture || '', cover: '', bio: '', role, verified, banned: 0, muted: 0, created_at: now, last_seen: now, points: 0, badges: '[]', name_color: '', avatar_frame: '' };
    }
    const token = jwt.sign({ sub: user.id, username: user.username, role: user.role, verified: !!user.verified, isAdmin: user.role === 'admin' || user.role === 'owner' }, process.env.JWT_SECRET, { expiresIn: '30d' });
    const userData = {
      id: user.id, username: user.username, display_name: user.display_name || user.username, picture: user.picture, cover: user.cover || '', bio: user.bio || '', role: user.role, verified: !!user.verified, isAdmin: user.role === 'admin' || user.role === 'owner', banned: !!user.banned, muted: !!user.muted, points: user.points || 0, badges: user.badges || '[]', name_color: user.name_color || '', avatar_frame: user.avatar_frame || '',
    };
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>
localStorage.setItem('majlis_token', ${JSON.stringify(token)});
localStorage.setItem('majlis_user', ${JSON.stringify(JSON.stringify(userData))});
window.location.href = '/chat';
</script></body></html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Set-Cookie', 'oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    return res.status(200).send(html);
  } catch (err) {
    console.error('Callback error:', err.message);
    return res.redirect(302, '/?error=internal');
  }
}

/* ============ MESSAGES ============ */
async function handleMessages(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  const isAdmin = !!user.isAdmin;
  if (req.method === 'GET') {
    const after = parseInt(req.query.after || '0', 10);
    const limit = Math.min(parseInt(req.query.limit || '50', 10), 100);
    try {
      await db.execute({ sql: 'UPDATE users SET last_seen = ? WHERE id = ?', args: [Date.now(), user.sub] });
      const adminFilter = isAdmin ? '' : "AND (m.deleted_by IS NULL OR m.deleted_by != 'admin')";
      let sql, args;
      if (after > 0) {
        sql = `SELECT m.id, m.content, m.reply_to, m.created_at, m.is_deleted, m.deleted_by, m.user_id, u.username, u.display_name, u.picture, u.role, u.verified, u.name_color, u.avatar_frame, u.badges
               FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.created_at > ? ${adminFilter} ORDER BY m.created_at ASC LIMIT ?`;
        args = [after, limit];
      } else {
        sql = `SELECT * FROM (
                 SELECT m.id, m.content, m.reply_to, m.created_at, m.is_deleted, m.deleted_by, m.user_id, u.username, u.display_name, u.picture, u.role, u.verified, u.name_color, u.avatar_frame, u.badges
                 FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE 1=1 ${adminFilter} ORDER BY m.created_at DESC LIMIT ?
               ) sub ORDER BY created_at ASC`;
        args = [limit];
      }
      const result = await db.execute({ sql, args });
      const messages = result.rows.map(row => {
        const deletedBy = row.deleted_by || '';
        const content = (row.is_deleted && deletedBy === 'user') ? null : row.content;
        return {
          id: row.id, user_id: row.user_id, username: row.username || 'User', display_name: row.display_name || row.username || 'User',
          picture: row.picture || null, role: row.role || 'user', verified: !!row.verified, content, reply_to: row.reply_to || null,
          is_deleted: !!row.is_deleted, deleted_by: deletedBy, created_at: Number(row.created_at),
          name_color: row.name_color || '', avatar_frame: row.avatar_frame || '', badges: row.badges || '[]'
        };
      });
      const setting = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: ['chat_open'] });
      return res.status(200).json({ ok: true, messages, chat_open: setting.rows[0]?.value === '1' });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'POST') {
    const { content, reply_to } = req.body || {};
    if (!content || typeof content !== 'string') return res.status(400).json({ ok: false, error: 'Content required' });
    const trimmed = content.trim();
    if (!trimmed) return res.status(400).json({ ok: false, error: 'Empty message' });
    if (trimmed.length > 2000) return res.status(400).json({ ok: false, error: 'Too long' });
    try {
      const userRow = await db.execute({ sql: 'SELECT banned, muted, points, name_color, avatar_frame, badges FROM users WHERE id = ?', args: [user.sub] });
      if (!userRow.rows.length) return res.status(404).json({ ok: false, error: 'User not found. Logout and login again.' });
      if (userRow.rows[0].banned) return res.status(403).json({ ok: false, error: 'You are banned' });
      if (userRow.rows[0].muted) return res.status(403).json({ ok: false, error: 'You are muted' });
      const setting = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: ['chat_open'] });
      const chatOpen = setting.rows[0]?.value === '1';
      if (!chatOpen && !user.isAdmin) return res.status(403).json({ ok: false, error: 'Chat is closed' });
      
      const newPoints = (userRow.rows[0].points || 0) + 5;
      await db.execute({ sql: 'UPDATE users SET points = ? WHERE id = ?', args: [newPoints, user.sub] });

      const id = crypto.randomUUID();
      const now = Date.now();
      await db.execute({ sql: `INSERT INTO messages (id, user_id, content, reply_to, is_deleted, deleted_by, created_at) VALUES (?, ?, ?, ?, 0, '', ?)`, args: [id, user.sub, trimmed, reply_to || null, now] });
      const u = await db.execute({ sql: 'SELECT username, display_name, picture, role, verified, name_color, avatar_frame, badges FROM users WHERE id = ?', args: [user.sub] });
      const uInfo = u.rows[0] || {};
      return res.status(200).json({
        ok: true, message: {
          id, user_id: user.sub, username: uInfo.username || user.username, display_name: uInfo.display_name || uInfo.username || user.username, picture: uInfo.picture || null, role: uInfo.role || user.role, verified: !!uInfo.verified, content: trimmed, reply_to: reply_to || null, is_deleted: false, deleted_by: '', created_at: now, name_color: uInfo.name_color || '', avatar_frame: uInfo.avatar_frame || '', badges: uInfo.badges || '[]'
        },
      });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'DELETE') {
    const id = req.query.id;
    if (!id) return res.status(400).json({ ok: false, error: 'id required' });
    try {
      const msg = await db.execute({ sql: 'SELECT user_id FROM messages WHERE id = ?', args: [id] });
      if (!msg.rows.length) return res.status(404).json({ ok: false, error: 'Not found' });
      const isOwner = msg.rows[0].user_id === user.sub;
      if (!isOwner && !user.isAdmin) return res.status(403).json({ ok: false, error: 'Forbidden' });
      const deletedBy = (user.isAdmin && !isOwner) ? 'admin' : 'user';
      await db.execute({ sql: 'UPDATE messages SET is_deleted = 1, deleted_by = ? WHERE id = ?', args: [deletedBy, id] });
      return res.status(200).json({ ok: true, deleted_by: deletedBy });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

/* ============ USERS ============ */
async function handleUsers(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  if (req.query.online === '1') {
    try {
      const cutoff = Date.now() - 60000;
      const result = await db.execute({ sql: `SELECT id, username, display_name, picture, role, verified, name_color, avatar_frame, badges FROM users WHERE last_seen > ? AND banned = 0 ORDER BY last_seen DESC LIMIT 50`, args: [cutoff] });
      return res.status(200).json({ ok: true, users: result.rows.map(r => ({ id: r.id, username: r.username, display_name: r.display_name || r.username, picture: r.picture, role: r.role, verified: !!r.verified, name_color: r.name_color || '', avatar_frame: r.avatar_frame || '', badges: r.badges || '[]' })) });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  const id = req.query.id;
  if (!id) return res.status(400).json({ ok: false, error: 'id required' });
  try {
    const result = await db.execute({ sql: `SELECT id, username, display_name, picture, cover, bio, role, verified, banned, created_at, points, name_color, avatar_frame, badges FROM users WHERE id = ?`, args: [id] });
    if (!result.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
    const u = result.rows[0];
    return res.status(200).json({ ok: true, user: { id: u.id, username: u.username, display_name: u.display_name || u.username, picture: u.picture, cover: u.cover || '', bio: u.bio, role: u.role, verified: !!u.verified, banned: !!u.banned, created_at: Number(u.created_at), points: Number(u.points || 0), name_color: u.name_color || '', avatar_frame: u.avatar_frame || '', badges: u.badges || '[]' } });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

/* ============ USERS: ME ============ */
async function handleMe(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method === 'GET') {
    try {
      const r = await db.execute({ sql: 'SELECT id, username, display_name, picture, cover, bio, role, verified, banned, muted, username_changed_at, name_changed_at, points, name_color, avatar_frame, badges FROM users WHERE id = ?', args: [user.sub] });
      if (!r.rows.length) return res.status(404).json({ ok: false, error: 'User not found. Logout and login again.' });
      const u = r.rows[0];
      return res.status(200).json({
        ok: true, user: { id: u.id, username: u.username, display_name: u.display_name || u.username, picture: u.picture || '', cover: u.cover || '', bio: u.bio || '', role: u.role, verified: !!u.verified, banned: !!u.banned, muted: !!u.muted, isAdmin: u.role === 'admin' || u.role === 'owner', username_changed_at: Number(u.username_changed_at || 0), name_changed_at: Number(u.name_changed_at || 0), points: Number(u.points || 0), name_color: u.name_color || '', avatar_frame: u.avatar_frame || '', badges: u.badges || '[]' },
      });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'POST') {
    const { username, display_name, picture, cover, bio } = req.body || {};
    const now = Date.now();
    try {
      const me = await db.execute({ sql: 'SELECT username, display_name, username_changed_at, name_changed_at, role FROM users WHERE id = ?', args: [user.sub] });
      if (!me.rows.length) return res.status(404).json({ ok: false, error: 'Not found' });
      const current = me.rows[0];
      const isOwner = current.role === 'owner';
      const sets = [];
      const args = [];
      if (typeof username === 'string' && username.trim() && username.trim().toLowerCase() !== String(current.username).toLowerCase()) {
        const clean = username.trim().toLowerCase().replace(/\s+/g, '');
        if (!/^[a-z0-9_]{3,8}$/.test(clean)) return res.status(400).json({ ok: false, error: 'Username: 3-8 chars, a-z 0-9 _' });
        if (!isOwner) {
          const sinceChange = now - Number(current.username_changed_at || 0);
          if (sinceChange < 7 * DAY) { const days = Math.ceil((7 * DAY - sinceChange) / DAY); return res.status(400).json({ ok: false, error: `Username locked ${days} day(s)` }); }
        }
        const taken = await db.execute({ sql: 'SELECT id FROM users WHERE username = ? AND id != ?', args: [clean, user.sub] });
        if (taken.rows.length) return res.status(400).json({ ok: false, error: 'Username taken' });
        sets.push('username = ?', 'username_changed_at = ?'); args.push(clean, now);
      }
      if (typeof display_name === 'string' && display_name.trim()) {
        const cleanName = display_name.trim().slice(0, 30);
        const oldName = (current.display_name || '').trim();
        if (cleanName !== oldName) {
          if (!isOwner) {
            const sinceChange = now - Number(current.name_changed_at || 0);
            if (sinceChange < 3 * DAY) { const days = Math.ceil((3 * DAY - sinceChange) / DAY); return res.status(400).json({ ok: false, error: `Name locked ${days} day(s)` }); }
          }
          sets.push('display_name = ?', 'name_changed_at = ?'); args.push(cleanName, now);
        }
      }
      if (typeof picture === 'string') {
        const isVideo = picture.startsWith('data:video/') || /\.(mp4|webm|mov|ogv)(\?|#|$)/i.test(picture);
        const isGif = picture.startsWith('data:image/gif') || /\.gif(\?|#|$)/i.test(picture);
        if ((isVideo || isGif) && !isOwner) return res.status(403).json({ ok: false, error: 'Only owner can use animated avatars' });
        const maxSize = isVideo ? 2000000 : (isGif ? 2000000 : 400000);
        if (picture.length > maxSize) return res.status(400).json({ ok: false, error: `File too large (max ${Math.round(maxSize / 1000)}KB)` });
        sets.push('picture = ?'); args.push(picture);
      }
      if (typeof cover === 'string') {
        const isVideo = cover.startsWith('data:video/') || /\.(mp4|webm|mov|ogv)(\?|#|$)/i.test(cover);
        const isGif = cover.startsWith('data:image/gif') || /\.gif(\?|#|$)/i.test(cover);
        if ((isVideo || isGif) && !isOwner) return res.status(403).json({ ok: false, error: 'Only owner can use animated covers' });
        const maxSize = isVideo ? 4000000 : (isGif ? 4000000 : 800000);
        if (cover.length > maxSize) return res.status(400).json({ ok: false, error: `File too large (max ${Math.round(maxSize / 1000)}KB)` });
        sets.push('cover = ?'); args.push(cover);
      }
      if (typeof bio === 'string') { sets.push('bio = ?'); args.push(bio.slice(0, 300)); }
      if (!sets.length) return res.status(400).json({ ok: false, error: 'Nothing to update' });
      args.push(user.sub);
      await db.execute({ sql: `UPDATE users SET ${sets.join(', ')} WHERE id = ?`, args });
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

/* ============ STORE ============ */
async function handleStore(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    try {
      const r = await db.execute({ sql: 'SELECT points, badges, name_color, avatar_frame FROM users WHERE id = ?', args: [user.sub] });
      return res.status(200).json({ ok: true, user: r.rows[0], items: STORE_ITEMS });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  if (req.method === 'POST') {
    const { itemId } = req.body || {};
    const item = STORE_ITEMS[itemId];
    if (!item) return res.status(400).json({ ok: false, error: 'العنصر غير موجود' });

    try {
      const r = await db.execute({ sql: 'SELECT points, badges, name_color, avatar_frame FROM users WHERE id = ?', args: [user.sub] });
      const u = r.rows[0];
      if (!u || u.points < item.price) return res.status(400).json({ ok: false, error: 'نقاطك مش كفاية' });

      let currentBadges = [];
      try { currentBadges = JSON.parse(u.badges || '[]'); } catch(e) {}
      if (item.type === 'badge' && currentBadges.includes(itemId)) {
        return res.status(400).json({ ok: false, error: 'عندك الشارة دي بالفعل' });
      }

      let newPoints = u.points - item.price;
      
      if (item.type === 'badge') {
        currentBadges.push(itemId);
        await db.execute({ sql: 'UPDATE users SET points = ?, badges = ? WHERE id = ?', args: [newPoints, JSON.stringify(currentBadges), user.sub] });
      } else if (item.type === 'name_color') {
        await db.execute({ sql: 'UPDATE users SET points = ?, name_color = ? WHERE id = ?', args: [newPoints, item.name, user.sub] });
      } else if (item.type === 'avatar_frame') {
        await db.execute({ sql: 'UPDATE users SET points = ?, avatar_frame = ? WHERE id = ?', args: [newPoints, item.name, user.sub] });
      }

      return res.status(200).json({ ok: true, message: 'تم الشراء بنجاح' });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

/* ============ ADMIN: USERS ============ */
async function handleAdminUsers(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const admin = requireAdmin(req, res);
  if (!admin) return;
  try {
    const result = await db.execute(`SELECT id, username, display_name, email, picture, role, verified, banned, muted, created_at, last_seen FROM users ORDER BY created_at DESC LIMIT 200`);
    const users = result.rows.map(u => ({ id: u.id, username: u.username, display_name: u.display_name || u.username, email: u.email, picture: u.picture, role: u.role, verified: !!u.verified, banned: !!u.banned, muted: !!u.muted, created_at: Number(u.created_at), last_seen: Number(u.last_seen) }));
    const stats = await db.execute(`SELECT COUNT(*) as total, SUM(CASE WHEN banned = 1 THEN 1 ELSE 0 END) as banned, SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) as verified, SUM(CASE WHEN role IN ('admin','owner') THEN 1 ELSE 0 END) as admins FROM users`);
    const msgStats = await db.execute(`SELECT COUNT(*) as total, SUM(CASE WHEN is_deleted = 1 THEN 1 ELSE 0 END) as deleted FROM messages`);
    const chatSetting = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: ['chat_open'] });
    return res.status(200).json({
      ok: true, users,
      stats: { users: Number(stats.rows[0]?.total || 0), banned: Number(stats.rows[0]?.banned || 0), verified: Number(stats.rows[0]?.verified || 0), admins: Number(stats.rows[0]?.admins || 0), messages: Number(msgStats.rows[0]?.total || 0), deletedMessages: Number(msgStats.rows[0]?.deleted || 0), chatOpen: chatSetting.rows[0]?.value === '1' },
    });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

/* ============ ADMIN: MESSAGES ============ */
async function handleAdminMessages(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  if (req.method === 'GET') {
    try {
      const result = await db.execute(`SELECT m.id, m.content, m.created_at, m.is_deleted, m.deleted_by, m.user_id, u.username, u.display_name, u.picture FROM messages m LEFT JOIN users u ON u.id = m.user_id ORDER BY m.created_at DESC LIMIT 100`);
      const messages = result.rows.map(m => ({ id: m.id, content: m.content, created_at: Number(m.created_at), is_deleted: !!m.is_deleted, deleted_by: m.deleted_by || '', user_id: m.user_id, username: m.display_name || m.username || 'User', picture: m.picture }));
      return res.status(200).json({ ok: true, messages });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'POST') {
    const { action } = req.body || {};
    try {
      if (action === 'toggle_chat') {
        const current = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: ['chat_open'] });
        const newVal = current.rows[0]?.value === '1' ? '0' : '1';
        await db.execute({ sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?', args: ['chat_open', newVal, newVal] });
        publishChatToggle(newVal === '1').catch(() => {});
        return res.status(200).json({ ok: true, chatOpen: newVal === '1' });
      }
      if (action === 'clear_deleted') { await db.execute('DELETE FROM messages WHERE is_deleted = 1'); return res.status(200).json({ ok: true }); }
      return res.status(400).json({ ok: false, error: 'Unknown action' });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

/* ============ ADMIN: ACTION ============ */
async function handleAdminAction(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const { action, userId, value } = req.body || {};
  if (!action || !userId) return res.status(400).json({ ok: false, error: 'Missing fields' });
  if (userId === admin.sub) return res.status(400).json({ ok: false, error: 'Cannot edit yourself' });
  try {
    const target = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] });
    if (!target.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
    const t = target.rows[0];
    if (t.role === 'owner') return res.status(403).json({ ok: false, error: 'Cannot edit owner' });
    switch (action) {
      case 'ban': await db.execute({ sql: 'UPDATE users SET banned = ? WHERE id = ?', args: [value ? 1 : 0, userId] }); publishUserEvent(userId, { type: 'banned', value: !!value }).catch(() => {}); return res.status(200).json({ ok: true });
      case 'mute': await db.execute({ sql: 'UPDATE users SET muted = ? WHERE id = ?', args: [value ? 1 : 0, userId] }); publishUserEvent(userId, { type: 'muted', value: !!value }).catch(() => {}); return res.status(200).json({ ok: true });
      case 'verify':
        if (admin.role !== 'owner') return res.status(403).json({ ok: false, error: 'Owner only' });
        await db.execute({ sql: 'UPDATE users SET verified = ? WHERE id = ?', args: [value ? 1 : 0, userId] });
        publishUserEvent(userId, { type: 'verified', value: !!value }).catch(() => {});
        return res.status(200).json({ ok: true });
      case 'role':
        if (admin.role !== 'owner') return res.status(403).json({ ok: false, error: 'Owner only' });
        if (!['user', 'admin'].includes(value)) return res.status(400).json({ ok: false, error: 'Invalid role' });
        await db.execute({ sql: 'UPDATE users SET role = ? WHERE id = ?', args: [value, userId] });
        publishUserEvent(userId, { type: 'role', value }).catch(() => {});
        return res.status(200).json({ ok: true });
      default: return res.status(400).json({ ok: false, error: 'Unknown action' });
    }
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

/* ============ ROUTER ============ */
export default async function handler(req, res) {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  let route = req.query.route || '';
  if (!route) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    route = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
    if (route === 'index' || route === '') route = '';
  }
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  for (const [key, val] of url.searchParams.entries()) {
    if (key !== 'route' && !(key in req.query)) req.query[key] = val;
  }

  if (route === 'auth/login') return handleLogin(req, res);
  if (route === 'auth/google-start') return handleGoogleStart(req, res);
  if (route === 'auth/google-callback') return handleGoogleCallback(req, res);
  if (route === 'messages') return handleMessages(req, res);
  if (route === 'users') return handleUsers(req, res);
  if (route === 'users/me') return handleMe(req, res);
  if (route === 'store') return handleStore(req, res);
  if (route === 'admin/users') return handleAdminUsers(req, res);
  if (route === 'admin/messages') return handleAdminMessages(req, res);
  if (route === 'admin/action') return handleAdminAction(req, res);

  return res.status(404).json({ ok: false, error: 'Route not found: ' + route });
              }
