import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { db } from '../lib/db.js';
import { publishUserEvent, publishChatToggle } from '../lib/ably.js';
import { requireAuth, requireAdmin, parseCookies, loadAdmins, findAdminByEmail } from '../lib/helpers.js';

const DAY = 24 * 60 * 60 * 1000;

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

async function verifyTurnstile(token) {
  if (!token) return { success: false };
  try {
    const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: process.env.TURNSTILE_SECRET_KEY || '0x4AAAAAAFzZAmqI_IK7QAPxH4K43a6WClk',
        response: token,
      }),
    });
    return await verifyRes.json();
  } catch (e) {
    return { success: false };
  }
}

async function handleLogin(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const { email, password, turnstileToken } = req.body || {};
  if (!email || !password) return res.status(400).json({ ok: false, error: 'Fill all fields' });

  const turnstileData = await verifyTurnstile(turnstileToken);
  if (!turnstileData.success) {
    return res.status(403).json({ ok: false, error: 'فشل التحقق الأمني (Cloudflare)، جرب تاني.' });
  }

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
    user: { id: userId, username, display_name: username, email: account.email, picture: null, cover: '', bio: 'Admin', role, verified: true, isAdmin: true, banned: false, muted: false, points: 0, name_color: '', avatar_frame: '', owned_items: '[]' },
  });
}

async function handleGoogleStart(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  
  const { turnstileToken } = req.body || {};
  
  const turnstileData = await verifyTurnstile(turnstileToken);
  if (!turnstileData.success) {
    return res.status(403).json({ ok: false, error: 'فشل التحقق الأمني (Cloudflare)، جرب تاني.' });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const baseUrl = process.env.SITE_URL || `https://${req.headers.host}`;
  const redirectUri = `${baseUrl}/api/auth/google-callback`;
  const state = crypto.randomBytes(16).toString('hex');
  const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', prompt: 'select_account', access_type: 'offline', state });
  
  res.setHeader('Set-Cookie', `oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`);
  
  return res.status(200).json({ 
    ok: true, 
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` 
  });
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
      user = { id, google_id: sub, email, username, display_name: name || username, picture: picture || '', cover: '', bio: '', role, verified, banned: 0, muted: 0, created_at: now, last_seen: now, points: 0 };
    }
    const token = jwt.sign({ sub: user.id, username: user.username, role: user.role, verified: !!user.verified, isAdmin: user.role === 'admin' || user.role === 'owner' }, process.env.JWT_SECRET, { expiresIn: '30d' });
    const userData = {
      id: user.id, username: user.username, display_name: user.display_name || user.username, picture: user.picture, cover: user.cover || '', bio: user.bio || '', role: user.role, verified: !!user.verified, isAdmin: user.role === 'admin' || user.role === 'owner', banned: !!user.banned, muted: !!user.muted, points: user.points || 0, name_color: user.name_color || '', avatar_frame: user.avatar_frame || '', owned_items: user.owned_items || '[]', streak: user.streak || 0, last_checkin: user.last_checkin || 0,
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
    return res.redirect(302, '/?error=internal');
  }
}

const MSG_GAP_MS = 3000;
async function tooFast(userId, table) {
  try {
    const r = await db.execute({ sql: `SELECT created_at FROM ${table} WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`, args: [userId] });
    if (!r.rows.length) return 0;
    const gap = Date.now() - Number(r.rows[0].created_at || 0);
    return gap < MSG_GAP_MS ? Math.ceil((MSG_GAP_MS - gap) / 1000) : 0;
  } catch (e) { return 0; }
}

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
        sql = `SELECT m.id, m.content, m.reply_to, m.created_at, m.is_deleted, m.deleted_by, m.user_id, u.username, u.display_name, u.picture, u.role, u.verified, u.name_color, u.avatar_frame FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.created_at > ? ${adminFilter} ORDER BY m.created_at ASC LIMIT ?`;
        args = [after, limit];
      } else {
        sql = `SELECT * FROM (SELECT m.id, m.content, m.reply_to, m.created_at, m.is_deleted, m.deleted_by, m.user_id, u.username, u.display_name, u.picture, u.role, u.verified, u.name_color, u.avatar_frame FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE 1=1 ${adminFilter} ORDER BY m.created_at DESC LIMIT ?) sub ORDER BY created_at ASC`;
        args = [limit];
      }
      const result = await db.execute({ sql, args });
      const messages = result.rows.map(row => {
        const deletedBy = row.deleted_by || '';
        const content = (row.is_deleted && deletedBy === 'user') ? null : row.content;
        return { id: row.id, user_id: row.user_id, username: row.username || 'User', display_name: row.display_name || row.username || 'User', picture: row.picture || null, role: row.role || 'user', verified: !!row.verified, name_color: row.name_color || '', avatar_frame: row.avatar_frame || '', content, reply_to: row.reply_to || null, is_deleted: !!row.is_deleted, deleted_by: deletedBy, created_at: Number(row.created_at) };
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
      const userRow = await db.execute({ sql: 'SELECT banned, muted FROM users WHERE id = ?', args: [user.sub] });
      if (!userRow.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
      if (userRow.rows[0].banned) return res.status(403).json({ ok: false, error: 'You are banned' });
      if (userRow.rows[0].muted) return res.status(403).json({ ok: false, error: 'You are muted' });
      const wait = await tooFast(user.sub, 'messages');
      if (wait) return res.status(429).json({ ok: false, error: `استنى ${wait} ثانية بين الرسايل`, retry_in: wait });
      const setting = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: ['chat_open'] });
      if (setting.rows[0]?.value !== '1' && !user.isAdmin) return res.status(403).json({ ok: false, error: 'Chat is closed' });
      const id = crypto.randomUUID();
      const now = Date.now();
      await db.execute({ sql: `INSERT INTO messages (id, user_id, content, reply_to, is_deleted, deleted_by, created_at) VALUES (?, ?, ?, ?, 0, '', ?)`, args: [id, user.sub, trimmed, reply_to || null, now] });
      await db.execute({ sql: 'UPDATE users SET points = points + 5 WHERE id = ?', args: [user.sub] });
      const pts = await db.execute({ sql: 'SELECT points, username, display_name, picture, role, verified, name_color, avatar_frame FROM users WHERE id = ?', args: [user.sub] });
      const uInfo = pts.rows[0] || {};
      return res.status(200).json({
        ok: true, new_points: Number(uInfo.points || 0),
        message: { id, user_id: user.sub, username: uInfo.username || user.username, display_name: uInfo.display_name || uInfo.username || user.username, picture: uInfo.picture || null, role: uInfo.role || user.role, verified: !!uInfo.verified, name_color: uInfo.name_color || '', avatar_frame: uInfo.avatar_frame || '', content: trimmed, reply_to: reply_to || null, is_deleted: false, deleted_by: '', created_at: now },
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

async function handleUsers(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  if (req.query.q) {
    const q = `%${req.query.q.trim()}%`;
    try {
      const result = await db.execute({
        sql: `SELECT id, username, display_name, picture, role, verified, points, bio, cover, name_color, avatar_frame, owned_items, created_at FROM users WHERE (username LIKE ? OR display_name LIKE ?) AND id != 'support-bot' AND banned = 0 ORDER BY username ASC LIMIT 20`,
        args: [q, q]
      });
      return res.status(200).json({ ok: true, users: result.rows });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  if (req.query.online === '1') {
    try {
      const cutoff = Date.now() - 60000;
      const result = await db.execute({ sql: `SELECT id, username, display_name, picture, role, verified FROM users WHERE last_seen > ? AND banned = 0 ORDER BY last_seen DESC LIMIT 50`, args: [cutoff] });
      return res.status(200).json({ ok: true, users: result.rows.map(r => ({ id: r.id, username: r.username, display_name: r.display_name || r.username, picture: r.picture, role: r.role, verified: !!r.verified })) });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  const id = req.query.id;
  if (!id) return res.status(400).json({ ok: false, error: 'id required' });
  try {
    const result = await db.execute({ sql: `SELECT id, username, display_name, picture, cover, bio, role, verified, banned, points, name_color, avatar_frame, owned_items, created_at FROM users WHERE id = ?`, args: [id] });
    if (!result.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
    const u = result.rows[0];
    return res.status(200).json({ ok: true, user: { id: u.id, username: u.username, display_name: u.display_name || u.username, picture: u.picture, cover: u.cover || '', bio: u.bio, role: u.role, verified: !!u.verified, banned: !!u.banned, points: Number(u.points || 0), name_color: u.name_color || '', avatar_frame: u.avatar_frame || '', owned_items: u.owned_items || '[]', created_at: Number(u.created_at) } });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleMe(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method === 'GET') {
    try {
      const r = await db.execute({ sql: 'SELECT id, username, display_name, picture, cover, bio, role, verified, banned, muted, points, name_color, avatar_frame, owned_items, streak, last_checkin, username_changed_at, name_changed_at FROM users WHERE id = ?', args: [user.sub] });
      if (!r.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
      const u = r.rows[0];
      return res.status(200).json({
        ok: true, user: { id: u.id, username: u.username, display_name: u.display_name || u.username, picture: u.picture || '', cover: u.cover || '', bio: u.bio || '', role: u.role, verified: !!u.verified, banned: !!u.banned, muted: !!u.muted, isAdmin: u.role === 'admin' || u.role === 'owner', points: Number(u.points || 0), name_color: u.name_color || '', avatar_frame: u.avatar_frame || '', owned_items: u.owned_items || '[]', streak: Number(u.streak || 0), last_checkin: Number(u.last_checkin || 0), username_changed_at: Number(u.username_changed_at || 0), name_changed_at: Number(u.name_changed_at || 0) },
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
        if (!/^[a-z0-9_]{3,8}$/.test(clean)) return res.status(400).json({ ok: false, error: 'Username: 3-8 chars' });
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
        if (cleanName !== (current.display_name || '').trim()) {
          if (!isOwner) {
            const sinceChange = now - Number(current.name_changed_at || 0);
            if (sinceChange < 3 * DAY) { const days = Math.ceil((3 * DAY - sinceChange) / DAY); return res.status(400).json({ ok: false, error: `Name locked ${days} day(s)` }); }
          }
          sets.push('display_name = ?', 'name_changed_at = ?'); args.push(cleanName, now);
        }
      }
      if (typeof picture === 'string') { sets.push('picture = ?'); args.push(picture.slice(0, 500000)); }
      if (typeof cover === 'string') { sets.push('cover = ?'); args.push(cover.slice(0, 1000000)); }
      if (typeof bio === 'string') { sets.push('bio = ?'); args.push(bio.slice(0, 300)); }
      if (!sets.length) return res.status(400).json({ ok: false, error: 'Nothing to update' });
      args.push(user.sub);
      await db.execute({ sql: `UPDATE users SET ${sets.join(', ')} WHERE id = ?`, args });
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleStoreBuy(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const { itemId, itemType, price } = req.body || {};
  if (!itemId || !itemType || !price) return res.status(400).json({ ok: false, error: 'Missing fields' });
  try {
    const r = await db.execute({ sql: 'SELECT points, owned_items FROM users WHERE id = ?', args: [user.sub] });
    if (!r.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
    const points = Number(r.rows[0].points || 0);
    if (points < price) return res.status(400).json({ ok: false, error: 'Insufficient points' });
    let owned = [];
    try { owned = JSON.parse(r.rows[0].owned_items || '[]'); } catch (e) { owned = []; }
    if (owned.includes(itemId)) return res.status(400).json({ ok: false, error: 'Already owned' });
    owned.push(itemId);
    const newPoints = points - price;
    if (itemType === 'name') {
      await db.execute({ sql: 'UPDATE users SET points = ?, owned_items = ?, name_color = ? WHERE id = ?', args: [newPoints, JSON.stringify(owned), itemId, user.sub] });
    } else {
      await db.execute({ sql: 'UPDATE users SET points = ?, owned_items = ?, avatar_frame = ? WHERE id = ?', args: [newPoints, JSON.stringify(owned), itemId, user.sub] });
    }
    return res.status(200).json({ ok: true, new_points: newPoints, owned_items: owned, equipped: itemId });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleStoreEquip(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const { itemId, itemType } = req.body || {};
  if (!itemType) return res.status(400).json({ ok: false, error: 'Missing fields' });
  try {
    if (itemId) {
      const r = await db.execute({ sql: 'SELECT owned_items FROM users WHERE id = ?', args: [user.sub] });
      if (!r.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
      let owned = [];
      try { owned = JSON.parse(r.rows[0].owned_items || '[]'); } catch (e) { owned = []; }
      if (!owned.includes(itemId)) return res.status(400).json({ ok: false, error: 'Not owned' });
    }
    if (itemType === 'name') {
      await db.execute({ sql: 'UPDATE users SET name_color = ? WHERE id = ?', args: [itemId || '', user.sub] });
    } else {
      await db.execute({ sql: 'UPDATE users SET avatar_frame = ? WHERE id = ?', args: [itemId || '', user.sub] });
    }
    return res.status(200).json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

/* ---------------------------------------------------------------- bot + notifications */

const BOT_DEFAULTS = {
  welcome: 'أهلاً بيك يا {name}! 👋\nأنا Support Bot. إزاي أقدر أساعدك النهارده؟',
  canned: [
    { q: 'ازاي اغير اسمي', a: 'من حسابي ثم تعديل الملف. تقدر تغيّر الاسم الظاهر مرة كل ٣٠ يوم.' },
    { q: 'النقاط بتتجاب ازاي', a: 'تسجيل الحضور اليومي، والمشاركة في الشات العام، وهدايا الإدارة.' },
    { q: 'الشات مقفول', a: 'الإدارة بتقفل الشات وقت الصيانة. هيفتح تاني وهتلاقي إشعار.' },
    { q: 'ازاي ابلغ عن مشكلة', a: 'من هنا نفس الشات، اختار «إبلاغ عن مشكلة» واكتب التفاصيل وأنا أفتحلك تذكرة.' }
  ],
  auto: {
    ticket_created: 'استلمت تذكرتك رقم {id}. هنرد عليك في أقرب وقت.',
    ticket_replied: 'تم الرد على تذكرتك #{id}.',
    points_added: 'تمت إضافة {value} نقطة لرصيدك 🎉',
    verified: 'تم توثيق حسابك ✅',
    welcome: 'أهلاً بيك في مجلس 👋'
  }
};

let schemaReady = false;
async function ensureBotSchema() {
  if (schemaReady) return;
  try {
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS bot_config (key TEXT PRIMARY KEY, value TEXT)', args: [] });
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, user_id TEXT, type TEXT, title TEXT, body TEXT, read INTEGER DEFAULT 0, created_at INTEGER)', args: [] });
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS bot_messages (id TEXT PRIMARY KEY, user_id TEXT, content TEXT, kind TEXT, read INTEGER DEFAULT 0, created_at INTEGER)', args: [] });
    schemaReady = true;
  } catch (e) {}
}

async function getBotConfig() {
  await ensureBotSchema();
  try {
    const r = await db.execute({ sql: "SELECT value FROM bot_config WHERE key = 'main'", args: [] });
    if (r.rows.length && r.rows[0].value) {
      const saved = JSON.parse(r.rows[0].value);
      return {
        welcome: saved.welcome || BOT_DEFAULTS.welcome,
        canned: Array.isArray(saved.canned) ? saved.canned : BOT_DEFAULTS.canned,
        auto: Object.assign({}, BOT_DEFAULTS.auto, saved.auto || {})
      };
    }
  } catch (e) {}
  return BOT_DEFAULTS;
}

async function notify(userId, type, title, body) {
  await ensureBotSchema();
  try {
    const id = 'N-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await db.execute({
      sql: 'INSERT INTO notifications (id, user_id, type, title, body, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
      args: [id, userId, type, title, body, Date.now()]
    });
    try {
      const bid = 'B-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const text = title && body && title !== body ? title + '\n' + body : (body || title || '');
      await db.execute({
        sql: 'INSERT INTO bot_messages (id, user_id, content, kind, read, created_at) VALUES (?, ?, ?, ?, 0, ?)',
        args: [bid, userId, String(text).slice(0, 800), type, Date.now()]
      });
    } catch (e) {}
    publishUserEvent(userId, { type: 'notification', kind: type, title, body }).catch(() => {});
  } catch (e) {}
}

/* ---------------------------------------------------------------- rooms (channels + groups) */

const DEFAULT_CHANNELS = [
  { slug: 'updates', name: 'التحديثات' },
  { slug: 'support', name: 'الدعم' },
  { slug: 'announcements', name: 'الإعلانات' }
];

let roomsReady = false;
async function ensureRoomSchema() {
  if (roomsReady) return;
  try {
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, kind TEXT, name TEXT, slug TEXT, owner_id TEXT, status TEXT, created_at INTEGER)', args: [] });
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS room_members (room_id TEXT, user_id TEXT, joined_at INTEGER, PRIMARY KEY (room_id, user_id))', args: [] });
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS room_messages (id TEXT PRIMARY KEY, room_id TEXT, user_id TEXT, content TEXT, reply_to TEXT, is_deleted INTEGER DEFAULT 0, created_at INTEGER)', args: [] });
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS reactions (message_id TEXT, room_id TEXT, user_id TEXT, emoji TEXT, created_at INTEGER, PRIMARY KEY (message_id, user_id, emoji))', args: [] });
    try { await db.execute({ sql: 'ALTER TABLE rooms ADD COLUMN picture TEXT', args: [] }); } catch (e) {}
    try { await db.execute({ sql: 'ALTER TABLE rooms ADD COLUMN banned INTEGER DEFAULT 0', args: [] }); } catch (e) {}
    roomsReady = true;
  } catch (e) {}
}

async function seedRoomsFor(userId) {
  await ensureRoomSchema();
  const now = Date.now();
  for (const ch of DEFAULT_CHANNELS) {
    const id = 'ch-' + ch.slug;
    await db.execute({ sql: 'INSERT OR IGNORE INTO rooms (id, kind, name, slug, owner_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', args: [id, 'channel', ch.name, ch.slug, '', 'live', now] });
    await db.execute({ sql: 'INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)', args: [id, userId, now] });
  }
  const personal = 'ch-me-' + userId;
  await db.execute({ sql: 'INSERT OR IGNORE INTO rooms (id, kind, name, slug, owner_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', args: [personal, 'channel', 'قناتي', 'me', userId, 'live', now] });
  await db.execute({ sql: 'INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)', args: [personal, userId, now] });
}

function roomRow(r, extra) {
  return Object.assign({
    id: r.id, kind: r.kind, name: r.name, slug: r.slug || '', owner_id: r.owner_id || '',
    picture: r.picture || '', banned: !!r.banned,
    last_text: r.last_text || '', last_at: Number(r.last_at || 0), last_name: r.last_name || '',
    last_verified: !!r.last_verified,
    members_count: Number(r.members_count || 0),
    status: r.status || 'live', created_at: Number(r.created_at || 0)
  }, extra || {});
}

async function handleRooms(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  await ensureRoomSchema();

  if (req.method === 'GET') {
    try {
      await seedRoomsFor(user.sub);
      const lastSql = `(SELECT m.content FROM room_messages m WHERE m.room_id = r.id AND m.is_deleted = 0 ORDER BY m.created_at DESC LIMIT 1) AS last_text,
                (SELECT m.created_at FROM room_messages m WHERE m.room_id = r.id AND m.is_deleted = 0 ORDER BY m.created_at DESC LIMIT 1) AS last_at,
                (SELECT u2.display_name FROM room_messages m LEFT JOIN users u2 ON u2.id = m.user_id WHERE m.room_id = r.id AND m.is_deleted = 0 ORDER BY m.created_at DESC LIMIT 1) AS last_name,
                (SELECT u2.verified FROM room_messages m LEFT JOIN users u2 ON u2.id = m.user_id WHERE m.room_id = r.id AND m.is_deleted = 0 ORDER BY m.created_at DESC LIMIT 1) AS last_verified`;
      const mine = await db.execute({ sql: `SELECT r.*, ${lastSql} FROM rooms r JOIN room_members m ON m.room_id = r.id WHERE m.user_id = ? ORDER BY r.created_at ASC`, args: [user.sub] });
      const publicLive = await db.execute({ sql: `SELECT r.*, ${lastSql} FROM rooms r WHERE r.status = 'live' AND r.kind = 'channel' AND r.owner_id != ? AND r.owner_id != '' AND COALESCE(r.banned, 0) = 0 LIMIT 100`, args: [user.sub] });
      const pending = await db.execute({ sql: "SELECT * FROM rooms WHERE status = 'pending' AND owner_id = ? LIMIT 50", args: [user.sub] });
      const counts = {};
      try {
        const c = await db.execute({ sql: 'SELECT room_id, COUNT(*) AS n FROM room_members GROUP BY room_id', args: [] });
        c.rows.forEach(x => { counts[x.room_id] = Number(x.n || 0); });
      } catch (e) {}
      const ids = {};
      const out = [];
      mine.rows.concat(publicLive.rows).forEach(r => {
        if (ids[r.id]) return;
        ids[r.id] = 1;
        out.push(roomRow(r, {
          members_count: counts[r.id] || 0,
          last_text: r.last_text || '',
          last_at: Number(r.last_at || 0),
          last_name: r.last_name || '',
          last_verified: !!r.last_verified
        }));
      });
      return res.status(200).json({
        ok: true,
        channels: out.filter(r => r.kind === 'channel'),
        groups: out.filter(r => r.kind === 'group'),
        pending: pending.rows.map(r => roomRow(r))
      });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  if (req.method === 'POST') {
    const { kind, name, members, picture } = req.body || {};
    const clean = String(name || '').trim().slice(0, 60);
    if (!clean) return res.status(400).json({ ok: false, error: 'Name required' });
    if (kind !== 'channel' && kind !== 'group') return res.status(400).json({ ok: false, error: 'Bad kind' });
    const isAdmin = user.isAdmin === true || user.role === 'admin' || user.role === 'owner';
    try {
      const id = (kind === 'channel' ? 'ch-' : 'gr-') + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const now = Date.now();
      /* a channel made by an admin goes live at once; anyone else waits for approval */
      const status = (kind === 'channel' && !isAdmin) ? 'pending' : 'live';
      const pic = cleanRoomPicture(picture) || '';
      await db.execute({ sql: 'INSERT INTO rooms (id, kind, name, slug, owner_id, status, created_at, picture) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', args: [id, kind, clean, '', user.sub, status, now, pic] });
      await db.execute({ sql: 'INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)', args: [id, user.sub, now] });
      if (kind === 'group' && Array.isArray(members)) {
        for (const m of members.slice(0, 50)) {
          if (!m || m === user.sub) continue;
          await db.execute({ sql: 'INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)', args: [id, m, now] });
        }
      }
      return res.status(200).json({ ok: true, room: roomRow({ id, kind, name: clean, owner_id: user.sub, status, created_at: now }), pending: status === 'pending' });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleRoomAction(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  await ensureRoomSchema();
  const url = new URL(req.url, 'http://x');
  const action = url.pathname.indexOf('/leave') >= 0 ? 'leave' : 'delete';
  const { room } = req.body || {};
  if (!room) return res.status(400).json({ ok: false, error: 'Missing room' });
  try {
    const r = await db.execute({ sql: 'SELECT * FROM rooms WHERE id = ?', args: [room] });
    if (!r.rows.length) return res.status(404).json({ ok: false, error: 'Room not found' });
    const row = r.rows[0];
    if (action === 'leave') {
      if (!row.owner_id) return res.status(400).json({ ok: false, error: 'Default channel' });
      await db.execute({ sql: 'DELETE FROM room_members WHERE room_id = ? AND user_id = ?', args: [room, user.sub] });
      return res.status(200).json({ ok: true });
    }
    if (row.owner_id !== user.sub) return res.status(403).json({ ok: false, error: 'Not your room' });
    await db.execute({ sql: 'DELETE FROM room_messages WHERE room_id = ?', args: [room] });
    await db.execute({ sql: 'DELETE FROM room_members WHERE room_id = ?', args: [room] });
    await db.execute({ sql: 'DELETE FROM rooms WHERE id = ?', args: [room] });
    return res.status(200).json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

function cleanRoomPicture(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(v) && v.length < 400000) return v;
  if (/^https?:\/\/[^\s]+$/i.test(v) && v.length < 600) return v;
  return null;
}

async function handleRoomUpdate(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  await ensureRoomSchema();
  const { room, name, picture } = req.body || {};
  if (!room) return res.status(400).json({ ok: false, error: 'Missing room' });
  try {
    const r = await db.execute({ sql: 'SELECT * FROM rooms WHERE id = ?', args: [room] });
    if (!r.rows.length) return res.status(404).json({ ok: false, error: 'Room not found' });
    const row = r.rows[0];
    if (row.owner_id !== user.sub) return res.status(403).json({ ok: false, error: 'Not your room' });
    if (row.banned) return res.status(403).json({ ok: false, error: 'Room banned' });
    const sets = [];
    const args = [];
    if (typeof name === 'string' && name.trim()) {
      const clean = name.trim().slice(0, 60);
      if (clean !== row.name) { sets.push('name = ?'); args.push(clean); }
    }
    if (typeof picture === 'string') {
      const pic = cleanRoomPicture(picture);
      if (pic === null) return res.status(400).json({ ok: false, error: 'صورة غير صالحة' });
      sets.push('picture = ?'); args.push(pic);
    }
    if (!sets.length) return res.status(400).json({ ok: false, error: 'Nothing to update' });
    args.push(room);
    await db.execute({ sql: `UPDATE rooms SET ${sets.join(', ')} WHERE id = ?`, args });
    const after = await db.execute({ sql: 'SELECT * FROM rooms WHERE id = ?', args: [room] });
    return res.status(200).json({ ok: true, room: roomRow(after.rows[0]) });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleRoomMember(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  await ensureRoomSchema();
  const { room, user: target, action } = req.body || {};
  if (!room || !target || (action !== 'add' && action !== 'kick')) return res.status(400).json({ ok: false, error: 'Bad request' });
  try {
    const r = await db.execute({ sql: 'SELECT * FROM rooms WHERE id = ?', args: [room] });
    if (!r.rows.length) return res.status(404).json({ ok: false, error: 'Room not found' });
    const row = r.rows[0];
    if (row.owner_id !== user.sub) return res.status(403).json({ ok: false, error: 'Not your room' });
    if (row.banned) return res.status(403).json({ ok: false, error: 'Room banned' });
    if (action === 'kick') {
      if (row.kind === 'channel') return res.status(403).json({ ok: false, error: 'مالك القناة ميقدرش يطرد متابع' });
      if (target === row.owner_id) return res.status(400).json({ ok: false, error: 'مش ممكن تطرد نفسك' });
      await db.execute({ sql: 'DELETE FROM room_members WHERE room_id = ? AND user_id = ?', args: [room, target] });
      return res.status(200).json({ ok: true, kicked: target });
    }
    const exists = await db.execute({ sql: 'SELECT id FROM users WHERE id = ? AND banned = 0', args: [target] });
    if (!exists.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
    await db.execute({ sql: 'INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)', args: [room, target, Date.now()] });
    return res.status(200).json({ ok: true, added: target });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleRoomMessages(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  await ensureRoomSchema();
  const url = new URL(req.url, 'http://x');
  const roomId = (req.query && req.query.room) || url.searchParams.get('room') || '';
  if (!roomId) return res.status(400).json({ ok: false, error: 'Missing room' });

  if (req.method === 'GET') {
    try {
      const gate = await db.execute({ sql: 'SELECT name, kind, banned FROM rooms WHERE id = ?', args: [roomId] });
      if (gate.rows.length && gate.rows[0].banned) {
        return res.status(200).json({ ok: true, banned: true, messages: [], room: { id: roomId, name: gate.rows[0].name || '', kind: gate.rows[0].kind || 'channel' } });
      }
      const q = String((req.query && req.query.q) || url.searchParams.get('q') || '').trim().slice(0, 80);
      if (q) {
        const found = await db.execute({
          sql: `SELECT m.id, m.content, m.created_at, m.user_id, u.username, u.display_name, u.role, u.verified
                FROM room_messages m LEFT JOIN users u ON u.id = m.user_id
                WHERE m.room_id = ? AND m.is_deleted = 0 AND m.content LIKE ?
                ORDER BY m.created_at DESC LIMIT 50`,
          args: [roomId, '%' + q + '%']
        });
        return res.status(200).json({ ok: true, query: q, results: found.rows.map(x => ({
          id: x.id, content: x.content || '', created_at: Number(x.created_at),
          user_id: x.user_id, display_name: x.display_name || x.username || '', verified: !!x.verified
        })) });
      }
      const before = Math.max(0, parseInt((req.query && req.query.before) || url.searchParams.get('before') || '0', 10) || 0);
      const PAGE = 50;
      const r = await db.execute({
        sql: `SELECT m.*, u.username, u.display_name, u.picture, u.role, u.verified, u.name_color, u.avatar_frame
              FROM room_messages m LEFT JOIN users u ON u.id = m.user_id
              WHERE m.room_id = ? ${before ? 'AND m.created_at < ?' : ''}
              ORDER BY m.created_at DESC LIMIT ${PAGE + 1}`,
        args: before ? [roomId, before] : [roomId]
      });
      const hasMore = r.rows.length > PAGE;
      if (hasMore) r.rows = r.rows.slice(0, PAGE);
      r.rows = r.rows.slice().reverse();
      const ids = r.rows.map(x => x.id);
      let reactions = [];
      if (ids.length) {
        const rq = await db.execute({
          sql: `SELECT message_id, emoji, COUNT(*) as n, GROUP_CONCAT(user_id) as users FROM reactions WHERE room_id = ? GROUP BY message_id, emoji`,
          args: [roomId]
        });
        reactions = rq.rows;
      }
      const byMsg = {};
      reactions.forEach(x => {
        byMsg[x.message_id] = byMsg[x.message_id] || [];
        byMsg[x.message_id].push({ emoji: x.emoji, count: Number(x.n || 0), users: String(x.users || '').split(',') });
      });
      const messages = r.rows.map(m => ({
        id: m.id, user_id: m.user_id, username: m.username || '', display_name: m.display_name || m.username || '',
        picture: m.picture || '', verified: !!m.verified, name_color: m.name_color || '', avatar_frame: m.avatar_frame || '',
        content: m.is_deleted ? 'رسالة اتشالت' : m.content, created_at: Number(m.created_at),
        reply_to: m.reply_to || '', is_deleted: !!m.is_deleted, reactions: byMsg[m.id] || []
      }));
      return res.status(200).json({ ok: true, messages, has_more: hasMore });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  if (req.method === 'POST') {
    const { content, reply_to } = req.body || {};
    const text = String(content || '').trim().slice(0, 2000);
    if (!text) return res.status(400).json({ ok: false, error: 'Empty message' });
    try {
      const gate = await db.execute({ sql: 'SELECT banned FROM rooms WHERE id = ?', args: [roomId] });
      if (gate.rows.length && gate.rows[0].banned) return res.status(403).json({ ok: false, error: 'Room banned' });
      const mem = await db.execute({ sql: 'SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?', args: [roomId, user.sub] });
      if (!mem.rows.length) return res.status(403).json({ ok: false, error: 'Not a member' });
      const wait = await tooFast(user.sub, 'room_messages');
      if (wait) return res.status(429).json({ ok: false, error: `استنى ${wait} ثانية بين الرسايل`, retry_in: wait });
      const id = 'rm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const now = Date.now();
      await db.execute({ sql: 'INSERT INTO room_messages (id, room_id, user_id, content, reply_to, is_deleted, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', args: [id, roomId, user.sub, text, reply_to || '', now] });
      const u = await db.execute({ sql: 'SELECT username, display_name, picture, role, verified, name_color, avatar_frame FROM users WHERE id = ?', args: [user.sub] });
      const row = u.rows[0] || {};
      return res.status(200).json({ ok: true, message: {
        id, user_id: user.sub, username: row.username || '', display_name: row.display_name || row.username || '',
        picture: row.picture || '', verified: !!row.verified, name_color: row.name_color || '', avatar_frame: row.avatar_frame || '',
        content: text, created_at: now, reply_to: reply_to || '', reactions: []
      } });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleReaction(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  await ensureRoomSchema();
  const { messageId, roomId, emoji } = req.body || {};
  const e = String(emoji || '').slice(0, 8);
  if (!messageId || !e) return res.status(400).json({ ok: false, error: 'Missing fields' });
  try {
    const exists = await db.execute({ sql: 'SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', args: [messageId, user.sub, e] });
    if (exists.rows.length) {
      await db.execute({ sql: 'DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', args: [messageId, user.sub, e] });
      return res.status(200).json({ ok: true, active: false });
    }
    await db.execute({ sql: 'INSERT INTO reactions (message_id, room_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)', args: [messageId, roomId || '', user.sub, e, Date.now()] });
    return res.status(200).json({ ok: true, active: true });
  } catch (err) { return res.status(500).json({ ok: false, error: err.message }); }
}

/* ---------------------------------------------------------------- direct messages */

let dmReady = false;
async function ensureDmSchema() {
  if (dmReady) return;
  try {
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS dms (id TEXT PRIMARY KEY, a_id TEXT, b_id TEXT, created_at INTEGER)', args: [] });
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS dm_messages (id TEXT PRIMARY KEY, dm_id TEXT, user_id TEXT, content TEXT, created_at INTEGER, read_at INTEGER DEFAULT 0)', args: [] });
    dmReady = true;
  } catch (e) {}
}

function dmId(a, b) {
  return 'dm-' + [a, b].sort().join('--');
}

/* prefix, then substring, then a small edit distance - over username and display name */
function rankUsers(rows, q) {
  const needle = String(q || '').toLowerCase().trim();
  if (!needle) return rows.slice(0, 10).map(r => Object.assign({}, r, { score: 0 }));
  const dist = (a, b) => {
    if (Math.abs(a.length - b.length) > 3) return 99;
    const m = a.length, n = b.length;
    let prev = new Array(n + 1).fill(0).map((_, i) => i);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  };
  const scored = rows.map(r => {
    const uname = String(r.username || '').toLowerCase();
    const dname = String(r.display_name || '').toLowerCase();
    let score = 0;
    if (uname.startsWith(needle) || dname.startsWith(needle)) score = 100;
    else if (uname.includes(needle) || dname.includes(needle)) score = 70;
    else {
      const d1 = dist(uname, needle), d2 = dist(dname, needle);
      const dmin = Math.min(d1, d2);
      const tolerance = needle.length <= 4 ? 1 : 2;
      if (dmin <= tolerance) score = 50 - dmin * 10;
      else if (uname.includes(needle.slice(0, Math.max(2, needle.length - 1)))) score = 20;
    }
    return Object.assign({}, r, { score });
  }).filter(r => r.score > 0);
  scored.sort((a, b) => b.score - a.score || String(a.username).localeCompare(String(b.username)));
  return scored.slice(0, 12);
}

async function handleUserSearch(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  const url = new URL(req.url, 'http://x');
  const q = (req.query && req.query.q) || url.searchParams.get('q') || '';
  try {
    const r = await db.execute({
      sql: `SELECT id, username, display_name, picture, role, verified, points, name_color, avatar_frame
            FROM users WHERE id != 'support-bot' AND banned = 0 LIMIT 300`,
      args: []
    });
    const rows = r.rows.filter(x => x.id !== user.sub).map(x => ({
      id: x.id, username: x.username, display_name: x.display_name || x.username, picture: x.picture || '',
      role: x.role, verified: !!x.verified, points: Number(x.points || 0),
      name_color: x.name_color || '', avatar_frame: x.avatar_frame || ''
    }));
    return res.status(200).json({ ok: true, users: rankUsers(rows, q) });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleDms(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  await ensureDmSchema();
  const url = new URL(req.url, 'http://x');
  const withId = (req.query && req.query.with) || url.searchParams.get('with') || '';

  if (req.method === 'GET' && !withId) {
    try {
      const r = await db.execute({
        sql: `SELECT d.id, d.a_id, d.b_id,
                (SELECT content FROM dm_messages m WHERE m.dm_id = d.id ORDER BY m.created_at DESC LIMIT 1) AS last_text,
                (SELECT created_at FROM dm_messages m WHERE m.dm_id = d.id ORDER BY m.created_at DESC LIMIT 1) AS last_at,
                (SELECT COUNT(*) FROM dm_messages m WHERE m.dm_id = d.id AND m.user_id != ? AND m.read_at = 0) AS unread
              FROM dms d WHERE d.a_id = ? OR d.b_id = ? ORDER BY last_at DESC LIMIT 50`,
        args: [user.sub, user.sub, user.sub]
      });
      const peerIds = r.rows.map(x => x.a_id === user.sub ? x.b_id : x.a_id);
      let people = { rows: [] };
      if (peerIds.length) {
        const ph = peerIds.map(() => '?').join(',');
        people = await db.execute({
          sql: `SELECT id, username, display_name, picture, role, verified, name_color, avatar_frame FROM users WHERE id IN (${ph})`,
          args: peerIds
        });
      }
      const byId = {};
      people.rows.forEach(p => { byId[p.id] = p; });
      const threads = r.rows.map(x => {
        const peerId = x.a_id === user.sub ? x.b_id : x.a_id;
        const p = byId[peerId] || {};
        return {
          id: x.id, peer: {
            id: peerId, username: p.username || '', display_name: p.display_name || p.username || '',
            picture: p.picture || '', verified: !!p.verified,
            name_color: p.name_color || '', avatar_frame: p.avatar_frame || ''
          },
          last_text: x.last_text || '', last_at: Number(x.last_at || 0), unread: Number(x.unread || 0)
        };
      });
      return res.status(200).json({ ok: true, threads });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  if (req.method === 'GET' && withId) {
    try {
      const id = dmId(user.sub, withId);
      const before = Math.max(0, parseInt((req.query && req.query.before) || url.searchParams.get('before') || '0', 10) || 0);
      const PAGE = 50;
      const r = await db.execute({
        sql: `SELECT m.*, u.username, u.display_name, u.picture, u.role, u.verified, u.name_color, u.avatar_frame
              FROM dm_messages m LEFT JOIN users u ON u.id = m.user_id
              WHERE m.dm_id = ? ${before ? 'AND m.created_at < ?' : ''}
              ORDER BY m.created_at DESC LIMIT ${PAGE + 1}`,
        args: before ? [id, before] : [id]
      });
      const hasMore = r.rows.length > PAGE;
      if (hasMore) r.rows = r.rows.slice(0, PAGE);
      r.rows = r.rows.slice().reverse();
      await db.execute({ sql: 'UPDATE dm_messages SET read_at = ? WHERE dm_id = ? AND user_id != ? AND read_at = 0', args: [Date.now(), id, user.sub] });
      return res.status(200).json({ ok: true, has_more: hasMore, messages: r.rows.map(m => ({
        id: m.id, user_id: m.user_id, username: m.username || '', display_name: m.display_name || m.username || '',
        picture: m.picture || '', verified: !!m.verified, name_color: m.name_color || '', avatar_frame: m.avatar_frame || '',
        content: m.content, created_at: Number(m.created_at)
      })) });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  if (req.method === 'POST') {
    const { to, content } = req.body || {};
    const text = String(content || '').trim().slice(0, 2000);
    if (!to || !text) return res.status(400).json({ ok: false, error: 'Missing fields' });
    try {
      const wait = await tooFast(user.sub, 'dm_messages');
      if (wait) return res.status(429).json({ ok: false, error: `استنى ${wait} ثانية بين الرسايل`, retry_in: wait });
      const id = dmId(user.sub, to);
      await db.execute({ sql: 'INSERT OR IGNORE INTO dms (id, a_id, b_id, created_at) VALUES (?, ?, ?, ?)', args: [id, [user.sub, to].sort()[0], [user.sub, to].sort()[1], Date.now()] });
      const mid = 'dm-msg-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const now = Date.now();
      await db.execute({ sql: 'INSERT INTO dm_messages (id, dm_id, user_id, content, created_at, read_at) VALUES (?, ?, ?, ?, ?, 0)', args: [mid, id, user.sub, text, now] });
      const u = await db.execute({ sql: 'SELECT username, display_name, picture, role, verified, name_color, avatar_frame FROM users WHERE id = ?', args: [user.sub] });
      const row = u.rows[0] || {};
      publishUserEvent(to, { type: 'dm', from: user.sub, from_name: row.display_name || row.username, content: text }).catch(() => {});
      return res.status(200).json({ ok: true, message: {
        id: mid, user_id: user.sub, username: row.username || '', display_name: row.display_name || row.username || '',
        picture: row.picture || '', verified: !!row.verified, name_color: row.name_color || '', avatar_frame: row.avatar_frame || '',
        content: text, created_at: now
      } });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleRoomMembers(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  await ensureRoomSchema();
  const url = new URL(req.url, 'http://x');
  const roomId = (req.query && req.query.room) || url.searchParams.get('room') || '';
  if (!roomId) return res.status(400).json({ ok: false, error: 'Missing room' });
  try {
    const r = roomId === 'general'
      ? await db.execute({
          sql: `SELECT id, username, display_name, picture, role, verified, points, name_color, avatar_frame
                FROM users WHERE banned = 0 ORDER BY points DESC LIMIT 200`,
          args: []
        })
      : await db.execute({
          sql: `SELECT u.id, u.username, u.display_name, u.picture, u.role, u.verified, u.points, u.name_color, u.avatar_frame
                FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at ASC LIMIT 200`,
          args: [roomId]
        });
    const roomInfo = await db.execute({ sql: 'SELECT id, kind, name, owner_id, banned FROM rooms WHERE id = ?', args: [roomId] });
    const info = roomInfo.rows[0] || {};
    const list = r.rows.map(u => ({
      id: u.id, username: u.username, display_name: u.display_name || u.username, picture: u.picture || '',
      role: u.role, verified: !!u.verified, points: Number(u.points || 0),
      name_color: u.name_color || '', avatar_frame: u.avatar_frame || ''
    }));
    return res.status(200).json({
      ok: true,
      members: list,
      followers: list.length,
      kind: info.kind || 'channel',
      name: info.name || '',
      owner_id: info.owner_id || '',
      banned: !!info.banned,
      can_manage: !!info.owner_id && info.owner_id === user.sub
    });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleAdminRooms(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  await ensureRoomSchema();
  const adminUrl = new URL(req.url, 'http://x');
  const wantAll = (req.query && req.query.all === '1') || adminUrl.searchParams.get('all') === '1';
  if (req.method === 'GET') {
    try {
      const sql = wantAll
        ? "SELECT r.*, u.username, u.display_name FROM rooms r LEFT JOIN users u ON u.id = r.owner_id WHERE r.status != 'rejected' ORDER BY COALESCE(r.banned, 0) DESC, r.created_at DESC LIMIT 200"
        : "SELECT r.*, u.username, u.display_name FROM rooms r LEFT JOIN users u ON u.id = r.owner_id WHERE r.status = 'pending' ORDER BY r.created_at DESC LIMIT 100";
      const r = await db.execute({ sql, args: [] });
      return res.status(200).json({ ok: true, rooms: r.rows.map(x => roomRow(x, { username: x.username || '', display_name: x.display_name || '' })) });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'POST') {
    const { roomId, action } = req.body || {};
    if (!roomId || ['approve', 'reject', 'ban', 'unban'].indexOf(action) < 0) return res.status(400).json({ ok: false, error: 'Bad request' });
    try {
      if (action === 'ban' || action === 'unban') {
        await db.execute({ sql: 'UPDATE rooms SET banned = ? WHERE id = ?', args: [action === 'ban' ? 1 : 0, roomId] });
      } else {
        await db.execute({ sql: 'UPDATE rooms SET status = ? WHERE id = ?', args: [action === 'approve' ? 'live' : 'rejected', roomId] });
      }
      try {
        const r = await db.execute({ sql: 'SELECT owner_id, name, kind FROM rooms WHERE id = ?', args: [roomId] });
        if (r.rows.length && r.rows[0].owner_id) {
          const owner = r.rows[0];
          if (action === 'ban') await notify(owner.owner_id, 'channel_banned', 'اتحظرت ' + (owner.kind === 'group' ? 'مجموعتك' : 'قناتك'), owner.name + ' — الإدارة أوقفتها.');
          else if (action === 'unban') await notify(owner.owner_id, 'channel_unbanned', 'اتفك الحظر عن ' + (owner.kind === 'group' ? 'مجموعتك' : 'قناتك'), owner.name + ' — بقت شغالة تاني.');
          else await notify(owner.owner_id, action === 'approve' ? 'channel_approved' : 'channel_rejected',
            action === 'approve' ? 'قناتك اتفعلت' : 'قناتك اترفضت', owner.name);
        }
      } catch (e) {}
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleBotConfig(req, res) {
  if (req.method === 'GET') {
    const cfg = await getBotConfig();
    return res.status(200).json({ ok: true, config: cfg });
  }
  if (req.method === 'POST') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = req.body || {};
    const next = {
      welcome: String(body.welcome || BOT_DEFAULTS.welcome).slice(0, 600),
      canned: (Array.isArray(body.canned) ? body.canned : BOT_DEFAULTS.canned)
        .filter(c => c && c.q && c.a)
        .slice(0, 40)
        .map(c => ({ q: String(c.q).slice(0, 160), a: String(c.a).slice(0, 800) })),
      auto: Object.assign({}, BOT_DEFAULTS.auto, body.auto || {})
    };
    await ensureBotSchema();
    try {
      await db.execute({ sql: "INSERT INTO bot_config (key, value) VALUES ('main', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [JSON.stringify(next)] });
      return res.status(200).json({ ok: true, config: next });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleBotMessages(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  await ensureBotSchema();
  if (req.method === 'GET') {
    try {
      const r = await db.execute({ sql: 'SELECT id, content, kind, read, created_at FROM bot_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 100', args: [user.sub] });
      await db.execute({ sql: 'UPDATE bot_messages SET read = 1 WHERE user_id = ? AND read = 0', args: [user.sub] });
      return res.status(200).json({ ok: true, messages: r.rows.map(m => ({
        id: m.id, content: m.content, kind: m.kind || 'notice', read: !!m.read, created_at: Number(m.created_at)
      })) });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'POST') {
    const text = String((req.body || {}).content || '').trim().slice(0, 800);
    const kind = (req.body || {}).kind === 'bot' ? 'bot' : 'user';
    if (!text) return res.status(400).json({ ok: false, error: 'Empty' });
    try {
      const id = 'B-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await db.execute({ sql: 'INSERT INTO bot_messages (id, user_id, content, kind, read, created_at) VALUES (?, ?, ?, ?, 1, ?)', args: [id, user.sub, text, kind, Date.now()] });
      return res.status(200).json({ ok: true, id });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

/* ---------------------------------------------------------------- unread */

let readMarksReady = false;
async function ensureReadSchema() {
  if (readMarksReady) return;
  try {
    await db.execute({ sql: 'CREATE TABLE IF NOT EXISTS read_marks (user_id TEXT, scope TEXT, target_id TEXT, last_at INTEGER, PRIMARY KEY (user_id, scope, target_id))', args: [] });
    readMarksReady = true;
  } catch (e) {}
}

async function unreadCounts(userId) {
  await ensureReadSchema();
  await ensureRoomSchema();
  const out = { bot: 0, public: 0, dm: 0, rooms: {}, total: 0 };
  try {
    const b = await db.execute({ sql: "SELECT COUNT(*) AS n FROM bot_messages WHERE user_id = ? AND read = 0 AND kind != 'user'", args: [userId] });
    out.bot = Number((b.rows[0] || {}).n || 0);
  } catch (e) {}
  try {
    const p = await db.execute({
      sql: `SELECT COUNT(*) AS n FROM messages m
            WHERE m.user_id != ? AND m.is_deleted = 0
              AND m.created_at > COALESCE((SELECT last_at FROM read_marks WHERE user_id = ? AND scope = 'public' AND target_id = ''), 0)`,
      args: [userId, userId]
    });
    out.public = Number((p.rows[0] || {}).n || 0);
  } catch (e) {}
  try {
    const d = await db.execute({
      sql: `SELECT COUNT(*) AS n FROM dm_messages m JOIN dms d ON d.id = m.dm_id
            WHERE (d.a_id = ? OR d.b_id = ?) AND m.user_id != ? AND m.read_at = 0`,
      args: [userId, userId, userId]
    });
    out.dm = Number((d.rows[0] || {}).n || 0);
  } catch (e) {}
  try {
    const r = await db.execute({
      sql: `SELECT m.room_id AS id, COUNT(*) AS n FROM room_messages m
            JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = ?
            LEFT JOIN read_marks rd ON rd.user_id = ? AND rd.scope = 'room' AND rd.target_id = m.room_id
            WHERE m.user_id != ? AND m.is_deleted = 0 AND m.created_at > COALESCE(rd.last_at, 0)
            GROUP BY m.room_id`,
      args: [userId, userId, userId]
    });
    r.rows.forEach(x => { out.rooms[x.id] = Number(x.n || 0); });
  } catch (e) {}
  out.total = out.bot + out.public + out.dm + Object.keys(out.rooms).reduce((sum, k) => sum + (out.rooms[k] || 0), 0);
  return out;
}

async function handleUnread(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  try {
    const counts = await unreadCounts(user.sub);
    return res.status(200).json(Object.assign({ ok: true }, counts));
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleRead(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  await ensureReadSchema();
  const body = req.body || {};
  if (body.scope === 'bot') {
    try {
      await db.execute({ sql: 'UPDATE bot_messages SET read = 1 WHERE user_id = ? AND read = 0', args: [user.sub] });
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  const scope = body.scope === 'room' ? 'room' : (body.scope === 'public' ? 'public' : '');
  if (!scope) return res.status(400).json({ ok: false, error: 'Bad scope' });
  const target = scope === 'room' ? String(body.id || '') : '';
  if (scope === 'room' && !target) return res.status(400).json({ ok: false, error: 'Missing room' });
  const at = Math.max(0, parseInt(body.at || 0, 10) || Date.now());
  try {
    await db.execute({
      sql: `INSERT INTO read_marks (user_id, scope, target_id, last_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id, scope, target_id) DO UPDATE SET last_at = MAX(read_marks.last_at, excluded.last_at)`,
      args: [user.sub, scope, target, at]
    });
    return res.status(200).json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleNotifications(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  await ensureBotSchema();
  if (req.method === 'GET') {
    try {
      const r = await db.execute({ sql: 'SELECT id, type, title, body, read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30', args: [user.sub] });
      return res.status(200).json({ ok: true, notifications: r.rows });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'POST') {
    const ids = (req.body && Array.isArray(req.body.ids)) ? req.body.ids : null;
    try {
      if (ids && ids.length) {
        for (const id of ids.slice(0, 50)) {
          await db.execute({ sql: 'UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?', args: [id, user.sub] });
        }
      } else {
        await db.execute({ sql: 'UPDATE notifications SET read = 1 WHERE user_id = ?', args: [user.sub] });
      }
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleAdminBroadcast(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const { userId, content, everyone } = req.body || {};
  const text = String(content || '').trim().slice(0, 1000);
  if (!text) return res.status(400).json({ ok: false, error: 'Empty message' });
  await ensureBotSchema();
  try {
    let targets = [];
    if (everyone) {
      const r = await db.execute({ sql: 'SELECT id FROM users WHERE id != ? LIMIT 500', args: ['support-bot'] });
      targets = r.rows.map(x => x.id);
    } else if (userId) {
      targets = [userId];
    }
    if (!targets.length) return res.status(400).json({ ok: false, error: 'No recipients' });
    for (const id of targets) await notify(id, 'admin_message', 'رسالة من الإدارة', text);
    return res.status(200).json({ ok: true, sent: targets.length });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleSupportTicket(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method === 'POST') {
    const { type, content } = req.body || {};
    if (!type || !content) return res.status(400).json({ ok: false, error: 'Missing fields' });
    if (content.length > 3000) return res.status(400).json({ ok: false, error: 'Too long' });
    try {
      const id = 'TKT-' + Date.now().toString().slice(-8);
      const now = Date.now();
      await db.execute({ sql: 'INSERT INTO tickets (id, user_id, type, content, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', args: [id, user.sub, type, content.trim(), 'pending', now] });
      try {
        const cfg = await getBotConfig();
        await notify(user.sub, 'ticket_created', 'تذكرة جديدة',
          (cfg.auto.ticket_created || '').replace('{id}', id));
      } catch (e) {}
      return res.status(200).json({ ok: true, ticket_id: id });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'GET') {
    try {
      const r = await db.execute({ sql: 'SELECT * FROM tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', args: [user.sub] });
      return res.status(200).json({ ok: true, tickets: r.rows });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

async function handleCheckin(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  try {
    const today = new Date().toISOString().slice(0, 10);
    const r = await db.execute({ sql: 'SELECT streak, last_checkin FROM users WHERE id = ?', args: [user.sub] });
    if (!r.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });
    const lastCheckin = Number(r.rows[0].last_checkin || 0);
    const lastDate = lastCheckin ? new Date(lastCheckin).toISOString().slice(0, 10) : '';
    if (lastDate === today) return res.status(400).json({ ok: false, error: 'Already checked in today' });
    const yesterday = new Date(Date.now() - DAY).toISOString().slice(0, 10);
    let newStreak = Number(r.rows[0].streak || 0);
    newStreak = (lastDate === yesterday) ? newStreak + 1 : 1;
    const rewards = [50, 75, 100, 125, 150, 175, 200];
    const dayInCycle = ((newStreak - 1) % 7);
    const reward = rewards[dayInCycle];
    const now = Date.now();
    const id = crypto.randomUUID();
    await db.execute({ sql: 'UPDATE users SET streak = ?, last_checkin = ?, points = points + ? WHERE id = ?', args: [newStreak, now, reward, user.sub] });
    await db.execute({ sql: 'INSERT INTO checkins (id, user_id, date, points, created_at) VALUES (?, ?, ?, ?, ?)', args: [id, user.sub, today, reward, now] });
    const pts = await db.execute({ sql: 'SELECT points FROM users WHERE id = ?', args: [user.sub] });
    return res.status(200).json({ ok: true, streak: newStreak, reward, new_points: Number(pts.rows[0].points || 0) });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

async function handleAdminUsers(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const admin = requireAdmin(req, res);
  if (!admin) return;
  try {
    const result = await db.execute(`SELECT id, username, display_name, email, picture, role, verified, banned, muted, points, created_at, last_seen FROM users ORDER BY created_at DESC LIMIT 200`);
    const users = result.rows.map(u => ({ id: u.id, username: u.username, display_name: u.display_name || u.username, email: u.email, picture: u.picture, role: u.role, verified: !!u.verified, banned: !!u.banned, muted: !!u.muted, points: Number(u.points || 0), created_at: Number(u.created_at), last_seen: Number(u.last_seen) }));
    const stats = await db.execute(`SELECT COUNT(*) as total, SUM(CASE WHEN banned = 1 THEN 1 ELSE 0 END) as banned, SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) as verified, SUM(CASE WHEN role IN ('admin','owner') THEN 1 ELSE 0 END) as admins FROM users`);
    const msgStats = await db.execute(`SELECT COUNT(*) as total, SUM(CASE WHEN is_deleted = 1 THEN 1 ELSE 0 END) as deleted FROM messages`);
    const ticketStats = await db.execute(`SELECT COUNT(*) as total, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending FROM tickets`);
    const chatSetting = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: ['chat_open'] });
    return res.status(200).json({
      ok: true, users,
      stats: { users: Number(stats.rows[0]?.total || 0), banned: Number(stats.rows[0]?.banned || 0), verified: Number(stats.rows[0]?.verified || 0), admins: Number(stats.rows[0]?.admins || 0), messages: Number(msgStats.rows[0]?.total || 0), deletedMessages: Number(msgStats.rows[0]?.deleted || 0), tickets: Number(ticketStats.rows[0]?.total || 0), pendingTickets: Number(ticketStats.rows[0]?.pending || 0), chatOpen: chatSetting.rows[0]?.value === '1' },
    });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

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

async function handleAdminTickets(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  if (req.method === 'GET') {
    try {
      const result = await db.execute(`SELECT t.*, u.username, u.display_name, u.picture, u.points FROM tickets t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC LIMIT 100`);
      return res.status(200).json({ ok: true, tickets: result.rows });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  if (req.method === 'POST') {
    const { ticketId, reply } = req.body || {};
    if (!ticketId || !reply) return res.status(400).json({ ok: false, error: 'Missing fields' });
    try {
      await db.execute({ sql: 'UPDATE tickets SET reply = ?, replied_at = ?, status = ? WHERE id = ?', args: [reply.trim().slice(0, 2000), Date.now(), 'replied', ticketId] });
      try {
        const t = await db.execute({ sql: 'SELECT user_id FROM tickets WHERE id = ?', args: [ticketId] });
        if (t.rows.length && t.rows[0].user_id) {
          const cfg = await getBotConfig();
          await notify(t.rows[0].user_id, 'ticket_replied', 'تم الرد على تذكرتك',
            (cfg.auto.ticket_replied || '').replace('{id}', ticketId));
        }
      } catch (e) {}
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }
  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}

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
      case 'verify': if (admin.role !== 'owner') return res.status(403).json({ ok: false, error: 'Owner only' }); await db.execute({ sql: 'UPDATE users SET verified = ? WHERE id = ?', args: [value ? 1 : 0, userId] }); publishUserEvent(userId, { type: 'verified', value: !!value }).catch(() => {}); return res.status(200).json({ ok: true });
      case 'role': if (admin.role !== 'owner') return res.status(403).json({ ok: false, error: 'Owner only' }); if (!['user', 'admin'].includes(value)) return res.status(400).json({ ok: false, error: 'Invalid role' }); await db.execute({ sql: 'UPDATE users SET role = ? WHERE id = ?', args: [value, userId] }); publishUserEvent(userId, { type: 'role', value }).catch(() => {}); return res.status(200).json({ ok: true });
      case 'add_points': if (!value || value < 1) return res.status(400).json({ ok: false, error: 'Invalid amount' }); await db.execute({ sql: 'UPDATE users SET points = points + ? WHERE id = ?', args: [value, userId] }); await notify(userId, 'points_added', 'تم استلام هدية من الإدارة', '+' + value + ' نقطة'); publishUserEvent(userId, { type: 'points_added', value }).catch(() => {}); return res.status(200).json({ ok: true });
      default: return res.status(400).json({ ok: false, error: 'Unknown action' });
    }
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
}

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
  if (route === 'store/buy') return handleStoreBuy(req, res);
  if (route === 'store/equip') return handleStoreEquip(req, res);
  if (route === 'support/ticket') return handleSupportTicket(req, res);
  if (route === 'checkin') return handleCheckin(req, res);
  if (route === 'admin/users') return handleAdminUsers(req, res);
  if (route === 'admin/messages') return handleAdminMessages(req, res);
  if (route === 'admin/tickets') return handleAdminTickets(req, res);
  if (route === 'bot/config') return handleBotConfig(req, res);
  if (route === 'notifications') return handleNotifications(req, res);
  if (route === 'unread') return handleUnread(req, res);
  if (route === 'read') return handleRead(req, res);
  if (route === 'bot/messages') return handleBotMessages(req, res);
  if (route === 'admin/broadcast') return handleAdminBroadcast(req, res);
  if (route === 'rooms') return handleRooms(req, res);
  if (route === 'rooms/messages') return handleRoomMessages(req, res);
  if (route === 'rooms/leave') return handleRoomAction(req, res);
  if (route === 'rooms/delete') return handleRoomAction(req, res);
  if (route === 'rooms/members') return handleRoomMembers(req, res);
  if (route === 'rooms/update') return handleRoomUpdate(req, res);
  if (route === 'rooms/member') return handleRoomMember(req, res);
  if (route === 'reactions') return handleReaction(req, res);
  if (route === 'admin/rooms') return handleAdminRooms(req, res);
  if (route === 'users/search') return handleUserSearch(req, res);
  if (route === 'dms') return handleDms(req, res);
  if (route === 'admin/action') return handleAdminAction(req, res);

  return res.status(404).json({ ok: false, error: 'Route not found: ' + route });
                                       }
