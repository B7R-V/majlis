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

function ensureViews() {
  if (!document.getElementById('profileView')) {
    const pv = document.createElement('div');
    pv.className = 'view hidden';
    pv.id = 'profileView';
    pv.innerHTML = '<div class="profile-wrap" id="profileContent"></div>';
    document.body.appendChild(pv);
  }
  if (!document.getElementById('editView')) {
    const ev = document.createElement('div');
    ev.className = 'view hidden';
    ev.id = 'editView';
    ev.innerHTML = '<div class="edit-wrap" id="editContent"></div>';
    document.body.appendChild(ev);
  }
  if (!document.getElementById('sidebarBackdrop')) {
    const sb = document.createElement('div');
    sb.className = 'sidebar-backdrop';
    sb.id = 'sidebarBackdrop';
    document.body.appendChild(sb);
  }
}

const messagesEl = $('#messages');
const composer = $('#composer');
const input = $('#messageInput');
const sendBtn = $('#sendBtn');
const replyBar = $('#replyBar');
const replyName = $('#replyName');
const replyText = $('#replyText');
const cancelReply = $('#cancelReply');
const onlineList = $('#onlineList');
const onlineCount = $('#onlineCount');
const sidebar = $('#sidebar');
const menuBtn = $('#menuBtn');
const adminPanelBtn = $('#adminPanelBtn');

let lastTimestamp = 0;
let replyTarget = null;
let messageMap = new Map();
let chatOpen = true;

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

const toastEl = $('#toast');
let toastTimer;
function toast(msg, type = '') {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
}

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

const BADGE_SVG = {
  owner: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>',
  admin: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg>',
  verified: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 2.4L18 3.5l.5 3.6L22 9l-2 3 2 3-3.5 1.9-.5 3.6-3.6-.9L12 22l-2.4-2.4L6 20.5l-.5-3.6L2 15l2-3-2-3 3.5-1.9L6 3.5l3.6.9L12 2zm-1.2 13.4l5.4-5.4-1.4-1.4-4 4-2-2-1.4 1.4 3.4 3.4z"/></svg>',
};

function badgesFor(u) {
  if (!u) return '';
  let h = '';
  if (u.role === 'owner') h += `<span class="badge owner" data-tip="Owner">${BADGE_SVG.owner}</span>`;
  else if (u.role === 'admin') h += `<span class="badge admin" data-tip="Admin">${BADGE_SVG.admin}</span>`;
  if (u.verified) h += `<span class="badge verified" data-tip="Verified">${BADGE_SVG.verified}</span>`;
  return h;
}

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(s) { return String(s ?? '').replace(/['"\\]/g, ''); }

function avatarHTML(picture, name, cls = 'avatar') {
  if (picture) return `<div class="${cls}" style="background-image:url('${escapeAttr(picture)}')"></div>`;
  const initial = (name || '?').toString().trim().charAt(0).toUpperCase() || '?';
  return `<div class="${cls}">${escapeHTML(initial)}</div>`;
}

function displayNameOf(u) {
  if (!u) return 'User';
  return u.display_name || u.username || 'User';
}

function attachBadgeClick(scope) {
  scope.querySelectorAll('.badge').forEach(b => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      b.classList.add('tip-open');
      document.querySelectorAll('.badge.tip-open').forEach(x => { if (x !== b) x.classList.remove('tip-open'); });
      clearTimeout(b._tipTimer);
      b._tipTimer = setTimeout(() => b.classList.remove('tip-open'), 1800);
    });
  });
}

function sortMessagesDOM() {
  const items = [...messagesEl.querySelectorAll('.msg')];
  items.sort((a, b) => (+a.dataset.ts || 0) - (+b.dataset.ts || 0));
  items.forEach(el => messagesEl.appendChild(el));
}

function renderMessage(m) {
  if (messageMap.has(m.id)) return;
  const isOwn = me && m.user_id === me.id;

  const el = document.createElement('div');
  el.className = 'msg' + (isOwn ? ' own' : '') + (m.is_deleted ? ' deleted' : '');
  el.dataset.id = m.id;
  el.dataset.ts = m.created_at;

  const parent = m.reply_to ? messageMap.get(m.reply_to) : null;
  const replyHTML = parent ? `
    <div class="msg-reply-preview" data-jump="${escapeAttr(parent.id)}">
      <span class="reply-name">${escapeHTML(displayNameOf(parent))}</span>
      <span class="reply-text">${escapeHTML((parent.content || '').slice(0, 60))}</span>
    </div>` : '';

  const showAuthor = !isOwn;

  el.innerHTML = `
    <div class="msg-avatar" data-user="${escapeAttr(m.user_id)}">${
      m.picture
        ? `<div style="width:100%;height:100%;background-image:url('${escapeAttr(m.picture)}');background-size:cover;background-position:center;border-radius:50%;"></div>`
        : escapeHTML((m.display_name || m.username || '?').charAt(0).toUpperCase())
    }</div>
    <div class="msg-body">
      ${showAuthor ? `<div class="msg-author-row" data-user="${escapeAttr(m.user_id)}">
        <span>${escapeHTML(m.display_name || m.username)}</span>
        ${badgesFor(m)}
      </div>` : ''}
      <div class="msg-bubble">
        ${replyHTML}
        <div class="msg-content">${m.is_deleted ? 'Message deleted' : escapeHTML(m.content || '').replace(/\n/g, '<br>')}</div>
        <div class="msg-time">${formatTime(m.created_at)}</div>
      </div>
    </div>
  `;

  el.querySelector('.msg-avatar')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openProfile(m.user_id);
  });
  el.querySelector('.msg-author-row')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openProfile(m.user_id);
  });
  el.querySelector('.msg-reply-preview')?.addEventListener('click', (e) => {
    e.stopPropagation();
    scrollToMsg(m.reply_to);
  });

  attachBadgeClick(el);
  attachSwipe(el.querySelector('.msg-body'), m);

  messagesEl.appendChild(el);
  messageMap.set(m.id, m);
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function attachSwipe(bodyEl, m) {
  if (!bodyEl) return;
  const bubble = bodyEl.querySelector('.msg-bubble');
  if (!bubble) return;

  let startX = 0, startY = 0, curX = 0, active = false, decided = false, horizontal = false;
  const TH = 55;
  const dir = (me && m.user_id === me.id) ? -1 : 1;

  bodyEl.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || m.is_deleted) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    curX = 0; active = true; decided = false; horizontal = false;
    bubble.style.transition = 'none';
  }, { passive: true });

  bodyEl.addEventListener('touchmove', (e) => {
    if (!active || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      horizontal = Math.abs(dx) > Math.abs(dy);
      decided = true;
    }
    if (!horizontal) return;
    const delta = dx * dir;
    if (delta < 0) return;
    curX = Math.min(delta, 80);
    bubble.style.transform = `translateX(${dir * curX}px)`;
  }, { passive: true });

  bodyEl.addEventListener('touchend', () => {
    if (!active) return;
    active = false;
    bubble.style.transition = '';
    bubble.style.transform = '';
    if (curX > TH) startReply(m);
  });
}

function startReply(m) {
  if (m.is_deleted) return;
  replyTarget = m;
  replyName.textContent = displayNameOf(m);
  replyText.textContent = (m.content || '').slice(0, 80);
  replyBar.classList.remove('hidden');
  input.focus();
}

cancelReply?.addEventListener('click', () => {
  replyTarget = null;
  replyBar.classList.add('hidden');
});

function scrollToBottom() {
  requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
}

function scrollToMsg(id) {
  const el = messagesEl.querySelector(`[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const b = el.querySelector('.msg-bubble');
  if (!b) return;
  const old = b.style.boxShadow;
  b.style.boxShadow = '0 0 0 3px var(--accent)';
  setTimeout(() => { b.style.boxShadow = old; }, 900);
}

async function pollMessages() {
  try {
    const url = lastTimestamp > 0 ? `/api/messages?after=${lastTimestamp}` : '/api/messages?limit=50';
    const data = await api(url);
    chatOpen = data.chat_open;
    updateChatLock();

    if (lastTimestamp === 0) {
      messagesEl.innerHTML = '';
      messageMap.clear();
      data.messages.forEach(renderMessage);
    } else {
      data.messages.forEach(renderMessage);
    }

    sortMessagesDOM();

    if (data.messages.length) {
      lastTimestamp = Math.max(...data.messages.map(x => x.created_at), lastTimestamp);
      scrollToBottom();
    }
  } catch (e) { console.error('poll error:', e.message); }
}

function updateChatLock() {
  if (!chatOpen && me && !me.isAdmin) {
    input.disabled = true;
    sendBtn.disabled = true;
    input.placeholder = 'Chat closed';
  } else {
    input.disabled = false;
    sendBtn.disabled = false;
    input.placeholder = 'Write a message...';
  }
}

async function sendMessage() {
  if (!input || !sendBtn) return;
  const content = input.value.trim();
  if (!content) return;

  sendBtn.disabled = true;
  try {
    const body = { content };
    if (replyTarget) body.reply_to = replyTarget.id;

    const data = await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify(body),
    });

    if (!data || !data.message) throw new Error('Invalid response');

    input.value = '';
    input.style.height = 'auto';
    replyTarget = null;
    replyBar?.classList.add('hidden');

    if (data.message.created_at > lastTimestamp) lastTimestamp = data.message.created_at;
    renderMessage(data.message);
    sortMessagesDOM();
    scrollToBottom();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    sendBtn.disabled = false;
  }
}

composer?.addEventListener('submit', (e) => {
  e.preventDefault();
  sendMessage();
});

sendBtn?.addEventListener('click', (e) => {
  e.preventDefault();
  sendMessage();
});

input?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
input?.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
});

async function pollOnline() {
  try {
    const data = await api('/api/users?online=1');
    onlineCount.textContent = data.users.length;
    onlineList.innerHTML = '';
    data.users.forEach(u => {
      const el = document.createElement('div');
      el.className = 'online-user';
      el.innerHTML = `
        ${avatarHTML(u.picture, u.display_name || u.username)}
        <div class="name">
          <span>${escapeHTML(u.display_name || u.username)}</span>
          ${badgesFor(u)}
        </div>
      `;
      el.addEventListener('click', () => openProfile(u.id));
      attachBadgeClick(el);
      onlineList.appendChild(el);
    });
  } catch (e) {}
}

function showView(name) {
  ensureViews();
  const map = { chat: 'chatView', profile: 'profileView', edit: 'editView' };
  Object.entries(map).forEach(([k, id]) => {
    const v = document.getElementById(id);
    if (v) v.classList.toggle('hidden', k !== name);
  });
  if (name === 'chat') scrollBottom();
}

async function openProfile(userId) {
  try {
    const data = await api('/api/users?id=' + encodeURIComponent(userId));
    const u = data.user;
    const isMe = me && u.id === me.id;
    const joined = new Date(u.created_at).toLocaleDateString('en-GB', { year: 'numeric', month: 'short' });
    const roleText = u.role === 'owner' ? 'Owner' : u.role === 'admin' ? 'Admin' : 'Member';
    const roleClass = u.role === 'owner' ? 'owner' : u.role === 'admin' ? 'admin' : 'member';

    const coverStyle = u.cover
      ? `background-image:url('${escapeAttr(u.cover)}');background-size:cover;background-position:center;`
      : '';

    let actionsHTML = '';
    if (isMe) {
      actionsHTML = `
        <button class="btn-primary" id="profileEditBtn">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          Edit Profile
        </button>
      `;
    }

    const days = Math.max(1, Math.floor((Date.now() - u.created_at) / 86400000));

    const html = `
      <div class="edit-header" style="margin-bottom:1rem">
        <button class="icon-btn" id="profileBack">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
        </button>
        <h2>Profile</h2>
      </div>

      <div class="profile-hero">
        <div class="profile-cover" style="${coverStyle}"></div>
        <div class="profile-body">
          <div class="profile-head">
            ${avatarHTML(u.picture, u.display_name || u.username, 'avatar avatar-xl')}
            <div class="profile-head-info">
              <div class="profile-display-name">
                ${escapeHTML(u.display_name || u.username)}
                ${badgesFor(u)}
              </div>
              <div class="profile-username">@${escapeHTML(u.username)}</div>
              <div class="profile-role-line">
                <span class="role-chip ${roleClass}">${roleText}</span>
                ${u.verified ? '<span class="role-chip verified">Verified</span>' : ''}
              </div>
            </div>
          </div>

          <div class="profile-bio-block">
            <span class="bio-label">Bio</span>
            ${u.bio ? escapeHTML(u.bio) : ''}
          </div>

          <div class="profile-stats">
            <div class="pstat"><div class="pstat-value">0</div><div class="pstat-label">Messages</div></div>
            <div class="pstat"><div class="pstat-value">0</div><div class="pstat-label">Followers</div></div>
            <div class="pstat"><div class="pstat-value">${days}</div><div class="pstat-label">Days</div></div>
          </div>

          <div class="profile-actions">${actionsHTML}</div>
        </div>
      </div>
    `;

    ensureViews();
    const box = document.getElementById('profileContent');
    if (!box) { toast('Error: profileContent missing', 'bad'); return; }
    box.innerHTML = html;
    attachBadgeClick(box);
    showView('profile');

    box.querySelector('#profileBack')?.addEventListener('click', () => showView('chat'));
    box.querySelector('#profileEditBtn')?.addEventListener('click', () => openEdit());
  } catch (e) { toast(e.message, 'bad'); }
}

async function fileToDataURL(file, maxSize = 200, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height) {
          if (width > maxSize) { height = height * (maxSize / width); width = maxSize; }
        } else {
          if (height > maxSize) { width = width * (maxSize / height); height = maxSize; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function openEdit() {
  try {
    const data = await api('/api/users/me');
    const u = data.user;

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const userCdDays = Math.ceil(Math.max(0, 7 * DAY - (now - (u.username_changed_at || 0))) / DAY);
    const nameCdDays = Math.ceil(Math.max(0, 3 * DAY - (now - (u.name_changed_at || 0))) / DAY);

    const html = `
      <div class="edit-header">
        <button class="icon-btn" id="backFromEdit">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
        </button>
        <h2>Edit Profile</h2>
      </div>

      <div class="edit-form">
        <div class="edit-preview">
          <div class="avatar avatar-lg" id="editPreviewAvatar"></div>
          <div class="edit-preview-info">
            <div class="edit-preview-name">
              <span id="editPreviewName">${escapeHTML(u.display_name || u.username)}</span>
              <span>${badgesFor(u)}</span>
            </div>
            <div class="edit-preview-hint">Live preview</div>
          </div>
        </div>

        <div>
          <label class="field-label">
            Username @
            ${userCdDays > 0 ? `<span class="field-note">locked ${userCdDays}d</span>` : ''}
          </label>
          <input type="text" class="field" id="editUsername" maxlength="8" value="${escapeAttr(u.username)}" ${userCdDays > 0 ? 'disabled' : ''} placeholder="username" />
          <div class="field-hint"><span>lowercase, a-z 0-9 _ (max 8)</span><span id="userCount"></span></div>
        </div>

        <div>
          <label class="field-label">
            Display Name
            ${nameCdDays > 0 ? `<span class="field-note">locked ${nameCdDays}d</span>` : ''}
          </label>
          <input type="text" class="field" id="editName" maxlength="30" value="${escapeAttr(u.display_name || u.username)}" ${nameCdDays > 0 ? 'disabled' : ''} />
          <div class="field-hint"><span></span><span id="nameCount">0/30</span></div>
        </div>

        <div>
          <label class="field-label">Avatar</label>
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.5rem;">
            <label class="btn-ghost" style="cursor:pointer;">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:1rem;height:1rem"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>
              Upload from device
              <input type="file" id="avatarFile" accept="image/*" style="display:none" />
            </label>
          </div>
          <input type="url" class="field" id="editPicture" value="${escapeAttr(u.picture || '')}" placeholder="or paste URL https://..." />
          <div class="avatar-choices" id="avatarPresets"></div>
        </div>

        <div>
          <label class="field-label">Cover Image</label>
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.5rem;">
            <label class="btn-ghost" style="cursor:pointer;">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:1rem;height:1rem"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>
              Upload from device
              <input type="file" id="coverFile" accept="image/*" style="display:none" />
            </label>
          </div>
          <input type="url" class="field" id="editCover" value="${escapeAttr(u.cover || '')}" placeholder="or paste URL https://..." />
        </div>

        <div>
          <label class="field-label">Bio</label>
          <textarea class="field" id="editBio" maxlength="300" rows="3" placeholder="Write a short bio...">${escapeHTML(u.bio || '')}</textarea>
          <div class="field-hint"><span></span><span id="bioCount">0/300</span></div>
        </div>

        <div class="edit-footer">
          <button class="btn-ghost" id="cancelEdit">Cancel</button>
          <button class="btn-primary" id="saveEdit">Save Changes</button>
        </div>
      </div>
    `;

    ensureViews();
    const box = document.getElementById('editContent');
    if (!box) { toast('Error: editContent missing', 'bad'); return; }
    box.innerHTML = html;
    showView('edit');

    const pvAv = box.querySelector('#editPreviewAvatar');
    const pvName = box.querySelector('#editPreviewName');

    function updatePreview() {
      const name = box.querySelector('#editName').value.trim() || 'User';
      const pic = box.querySelector('#editPicture').value.trim();
      if (pic) {
        pvAv.style.backgroundImage = `url('${pic.replace(/'/g, '')}')`;
        pvAv.textContent = '';
      } else {
        pvAv.style.backgroundImage = '';
        pvAv.textContent = name.charAt(0).toUpperCase();
      }
      pvName.textContent = name;
    }

    function updateCounts() {
      const un = box.querySelector('#editUsername').value.length;
      const n = box.querySelector('#editName').value.length;
      const b = box.querySelector('#editBio').value.length;
      const uC = box.querySelector('#userCount');
      if (uC) uC.textContent = `${un}/8`;
      box.querySelector('#nameCount').textContent = `${n}/30`;
      box.querySelector('#bioCount').textContent = `${b}/300`;
    }

    const presetURLs = [
      'https://api.dicebear.com/7.x/avataaars/svg?seed=B7R',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Ahmed',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Sara',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Layla',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Yousef',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Mohamed',
    ];

    function renderPresets() {
      const container = box.querySelector('#avatarPresets');
      if (!container) return;
      container.innerHTML = '';
      presetURLs.forEach(url => {
        const d = document.createElement('div');
        d.className = 'avatar-choice';
        d.style.backgroundImage = `url('${url}')`;
        if (box.querySelector('#editPicture').value === url) d.classList.add('active');
        d.addEventListener('click', () => {
          box.querySelector('#editPicture').value = url;
          renderPresets();
          updatePreview();
        });
        container.appendChild(d);
      });
    }

    box.querySelector('#editName').addEventListener('input', () => { updatePreview(); updateCounts(); });
    box.querySelector('#editPicture').addEventListener('input', () => { updatePreview(); renderPresets(); });
    box.querySelector('#editBio').addEventListener('input', updateCounts);
    box.querySelector('#editUsername').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/[^a-z0-9_]/g, '').toLowerCase().slice(0, 8);
      updateCounts();
    });

    box.querySelector('#avatarFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataURL = await fileToDataURL(file, 200, 0.75);
        box.querySelector('#editPicture').value = dataURL;
        updatePreview();
        renderPresets();
      } catch (err) { toast('Failed to load image', 'bad'); }
    });

    box.querySelector('#coverFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataURL = await fileToDataURL(file, 800, 0.7);
        box.querySelector('#editCover').value = dataURL;
      } catch (err) { toast('Failed to load image', 'bad'); }
    });

    box.querySelector('#backFromEdit').addEventListener('click', () => showView('chat'));
    box.querySelector('#cancelEdit').addEventListener('click', () => showView('chat'));

    box.querySelector('#saveEdit').addEventListener('click', async () => {
      const body = {
        username: box.querySelector('#editUsername').value.trim(),
        display_name: box.querySelector('#editName').value.trim(),
        picture: box.querySelector('#editPicture').value.trim(),
        cover: box.querySelector('#editCover').value.trim(),
        bio: box.querySelector('#editBio').value.trim(),
      };
      try {
        await api('/api/users/me', { method: 'POST', body: JSON.stringify(body) });
        toast('Saved', 'ok');
        const fresh = await api('/api/users/me');
        me = fresh.user;
        localStorage.setItem('majlis_user', JSON.stringify(me));
        renderSidebarUser();
        await pollOnline();
        await pollMessages();
        showView('chat');
      } catch (e) {
        toast(e.message, 'bad');
      }
    });

    updatePreview();
    updateCounts();
    renderPresets();
  } catch (e) { toast(e.message, 'bad'); }
}

function renderSidebarUser() {
  const box = document.getElementById('sidebarUser');
  if (!box || !me) return;
  box.innerHTML = `
    ${avatarHTML(me.picture, me.display_name || me.username)}
    <div class="user-info">
      <div class="user-name">
        <span>${escapeHTML(me.display_name || me.username || 'User')}</span>
        ${badgesFor(me)}
      </div>
      <div class="user-status"><span class="live-dot"></span><span>Online</span></div>
    </div>
  `;
  attachBadgeClick(box);
  box.onclick = () => openProfile(me.id);
}

menuBtn?.addEventListener('click', () => {
  const sb = document.getElementById('sidebarBackdrop');
  sidebar.classList.add('open');
  sb?.classList.add('show');
});

document.addEventListener('click', (e) => {
  if (e.target.id === 'sidebarBackdrop') {
    sidebar.classList.remove('open');
    e.target.classList.remove('show');
  }
});

document.getElementById('goProfileBtn')?.addEventListener('click', () => {
  openProfile(me.id);
  sidebar.classList.remove('open');
  document.getElementById('sidebarBackdrop')?.classList.remove('show');
});

document.getElementById('mobileProfileBtn')?.addEventListener('click', () => openProfile(me.id));

document.getElementById('logoutBtn')?.addEventListener('click', () => {
  localStorage.removeItem('majlis_token');
  localStorage.removeItem('majlis_user');
  window.location.href = '/';
});

/* ============ ADMIN GUARD (secure) ============ */
async function goToAdmin() {
  try {
    const r = await fetch('/api/admin-start', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!r.ok) {
      toast('Access denied', 'bad');
      return;
    }
    window.location.href = '/admin';
  } catch {
    toast('Access denied', 'bad');
  }
}

async function init() {
  ensureViews();

  if (!me || !me.id) {
    try {
      const data = await api('/api/users/me');
      me = data.user;
      localStorage.setItem('majlis_user', JSON.stringify(me));
    } catch (e) {
      localStorage.removeItem('majlis_token');
      localStorage.removeItem('majlis_user');
      window.location.href = '/';
      return;
    }
  }

  if (me.isAdmin) {
    adminPanelBtn?.classList.remove('hidden');
    adminPanelBtn?.addEventListener('click', goToAdmin);
  }

  renderSidebarUser();
  await pollMessages();
  await pollOnline();
  scrollToBottom();
  setInterval(pollMessages, 3000);
  setInterval(pollOnline, 5000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { pollMessages(); pollOnline(); }
});

init();
