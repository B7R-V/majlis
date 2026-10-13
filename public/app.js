const $ = (s, el = document) => el.querySelector(s);

const token = localStorage.getItem('majlis_token');
if (!token) window.location.href = '/';

let me = null;
try {
  const stored = localStorage.getItem('majlis_user');
  if (stored) {
    const parsed = JSON.parse(stored);
    if (parsed && parsed.id) me = parsed;
  }
} catch (e) { me = null; }

if (!me) {
  localStorage.clear();
  window.location.href = '/';
}

const messagesEl = $('#messages');
const composer = $('#composer');
const input = $('#messageInput');
const sendBtn = $('#sendBtn');
const onlineList = $('#onlineList');
const onlineCount = $('#onlineCount');

let lastTimestamp = 0;
let messageMap = new Map();
let lastOnlineIds = '';

const api = (path, opts = {}) =>
  fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
      ...(opts.headers || {}),
    },
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) {
      localStorage.clear();
      window.location.href = '/';
      throw new Error('Session expired');
    }
    if (!r.ok || !data.ok) throw new Error(data.error || 'Error');
    return data;
  });

/* Toast */
const toastEl = $('#toast');
let toastTimer;
function toast(msg, type = '') {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
}

/* Theme */
const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);
document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
  btn.addEventListener('click', () => {
    const c = document.documentElement.getAttribute('data-theme');
    const n = c === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', n);
    localStorage.setItem('majlis_theme', n);
  });
});

/* Utils */
function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(s) { return String(s ?? '').replace(/['"\\]/g, ''); }

function avatarHTML(picture, name, cls = 'avatar') {
  if (picture) return `<div class="${cls}" style="background-image:url('${escapeAttr(picture)}')"></div>`;
  const initial = (name || '?').toString().trim().charAt(0).toUpperCase() || '?';
  return `<div class="${cls}">${escapeHTML(initial)}</div>`;
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function isAtBottom() {
  return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
}

/* Sidebar user */
function renderSidebarUser() {
  const box = document.getElementById('sidebarUser');
  if (!box || !me) return;
  box.innerHTML = `
    ${avatarHTML(me.picture, me.display_name || me.username)}
    <div class="user-info">
      <div class="user-name">
        <span>${escapeHTML(me.display_name || me.username || 'User')}</span>
      </div>
    </div>
  `;
}

/* Render message */
function renderMessage(m) {
  if (messageMap.has(m.id)) return;
  const isOwn = me && m.user_id === me.id;

  const el = document.createElement('div');
  el.className = 'msg' + (isOwn ? ' own' : '');
  el.dataset.id = m.id;
  el.dataset.ts = m.created_at;

  const showAvatar = !isOwn;

  el.innerHTML = `
    ${showAvatar ? `<div class="msg-avatar">${
      m.picture
        ? `<div style="width:100%;height:100%;background-image:url('${escapeAttr(m.picture)}');background-size:cover;background-position:center;border-radius:50%;"></div>`
        : escapeHTML((m.display_name || m.username || '?').charAt(0).toUpperCase())
    }</div>` : ''}
    <div class="msg-body">
      ${showAvatar ? `<div class="msg-author">${escapeHTML(m.display_name || m.username)}</div>` : ''}
      <div class="msg-bubble">
        <div class="msg-content">${escapeHTML(m.content || '').replace(/\n/g, '<br>')}</div>
        <div class="msg-time">${formatTime(m.created_at)}</div>
      </div>
    </div>
  `;

  messagesEl.appendChild(el);
  messageMap.set(m.id, m);
}

/* Poll messages */
async function pollMessages() {
  try {
    const url = lastTimestamp > 0 ? `/api/messages?after=${lastTimestamp}` : '/api/messages?limit=50';
    const data = await api(url);

    if (!data.messages.length) return;

    const wasAtBottom = isAtBottom();

    if (lastTimestamp === 0) {
      messagesEl.innerHTML = '';
      messageMap.clear();
      data.messages.forEach(renderMessage);
      requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
    } else {
      data.messages.forEach(renderMessage);
      if (wasAtBottom) {
        requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
      }
    }

    lastTimestamp = Math.max(...data.messages.map(x => x.created_at), lastTimestamp);
  } catch (e) {
    console.error('poll error:', e.message);
  }
}

/* Poll online */
async function pollOnline() {
  try {
    const data = await api('/api/users?online=1');

    const ids = data.users.map(u => u.id).sort().join(',');
    if (ids === lastOnlineIds) return;
    lastOnlineIds = ids;

    onlineCount.textContent = data.users.length;
    onlineList.innerHTML = '';
    data.users.forEach(u => {
      const el = document.createElement('div');
      el.className = 'online-user';
      el.innerHTML = `
        ${avatarHTML(u.picture, u.display_name || u.username)}
        <div class="name">${escapeHTML(u.display_name || u.username)}</div>
      `;
      onlineList.appendChild(el);
    });
  } catch (e) {}
}

/* Send message */
async function sendMessage() {
  const content = input.value.trim();
  if (!content) return;

  sendBtn.disabled = true;
  try {
    const data = await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ content }),
    });

    input.value = '';
    input.style.height = 'auto';

    if (data.message.created_at > lastTimestamp) {
      lastTimestamp = data.message.created_at;
    }
    renderMessage(data.message);
    requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    sendBtn.disabled = false;
  }
}

/* Form */
composer?.addEventListener('submit', (e) => {
  e.preventDefault();
  sendMessage();
});

sendBtn?.addEventListener('click', (e) => {
  e.preventDefault();
  sendMessage();
});

input?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

input?.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
});

/* Logout */
document.getElementById('logoutBtn')?.addEventListener('click', () => {
  localStorage.removeItem('majlis_token');
  localStorage.removeItem('majlis_user');
  window.location.href = '/';
});

/* Init */
async function init() {
  renderSidebarUser();
  await pollMessages();
  await pollOnline();

  setInterval(pollMessages, 3000);
  setInterval(pollOnline, 5000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    pollMessages();
    pollOnline();
  }
});

init();
