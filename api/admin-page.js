import jwt from 'jsonwebtoken';
import { ADMIN_HTML } from '../lib/admin-html.js';

function parseCookies(header = '') {
  const out = {};
  header.split(';').forEach(p => {
    const [k, ...v] = p.trim().split('=');
    if (k) out[k] = decodeURIComponent(v.join('='));
  });
  return out;
}

function forbiddenPage(res) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  return res.status(403).send(`<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>403</title>
<style>
body { margin:0; height:100vh; display:grid; place-items:center; background:#0d0f12; color:#e6e9ef; font-family:system-ui, sans-serif; }
.box { text-align:center; padding:2rem; max-width:400px; }
.icon { width:4rem; height:4rem; margin:0 auto 1rem; border-radius:50%; background:rgba(209,90,90,.1); border:2px solid rgba(209,90,90,.3); display:grid; place-items:center; color:#d15a5a; }
h1 { font-size:1.4rem; margin-bottom:.5rem; color:#d15a5a; }
p { color:#9aa3b2; font-size:.9rem; }
a { color:#5b8ac4; text-decoration:none; display:inline-block; margin-top:1rem; }
</style></head><body>
<div class="box">
  <div class="icon"><svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M4.93 4.93l14.14 14.14"/></svg></div>
  <h1>403 Forbidden</h1>
  <p>You don't have permission to access this page.</p>
  <a href="/chat.html">← Back to Chat</a>
</div>
</body></html>`);
}

export default function handler(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.admin_access;

  if (!token) return forbiddenPage(res);

  let user;
  try {
    user = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return forbiddenPage(res);
  }

  if (!user || !user.isAdmin) {
    return forbiddenPage(res);
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(ADMIN_HTML);
}
