const $ = (s, el = document) => el.querySelector(s);

const token = localStorage.getItem('majlis_token');
if (!token) {
  window.location.replace('/index.html');
  throw new Error('No token');
}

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
  window.location.replace('/index.html');
  throw new Error('No user');
}

const messagesEl = $('#messages');
const composer = $('#composer');
const input = $('#messageInput');
const sendBtn = $('#sendBtn');
const onlineList = $('#onlineList');
const onlineCount = $('#onlineCount');
const sidebar = $('#sidebar');
const sidebarBackdrop = $('#sidebarBackdrop');
const menuBtn = $('#menuBtn');
const sidebarClose = $('#sidebarClose');
const adminPanelBtn = $('#adminPanelBtn');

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
      window.location.replace('/index.html');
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

/* Sidebar open/close */
function openSidebar() {
  sidebar.classList.add('open');
  sidebarBackdrop.classList.add('show');
}
function closeSidebar() {
  sidebar.classList.remove('open');
  sidebarBackdrop.classList.remove('show');
}

menuBtn?.addEventListener('click', openSidebar);
sidebarClose?.addEventListener('click', closeSidebar);
sidebarBackdrop?.addEventListener('click', closeSidebar);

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

/* View switcher */
function showView(name) {
  const map = { chat: 'chatView', profile: 'profileView', edit: 'editView' };
  Object.entries(map).forEach(([k, id]) => {
    const v = document.getElementById(id);
    if (v) v.classList.toggle('hidden', k !== name);
  });
  if (name === 'chat') {
    requestAnimationFrame(() => {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    });
  }
  closeSidebar();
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
  box.onclick = () => openProfile(me.id);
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
    ${showAvatar ? `<div class="msg-avatar" data-user="${escapeAttr(m.user_id)}">${
      m.picture
        ? `<div style="width:100%;height:100%;background-image:url('${escapeAttr(m.picture)}');background-size:cover;background-position:center;border-radius:50%;"></div>`
        : escapeHTML((m.display_name || m.username || '?').charAt(0).toUpperCase())
    }</div>` : ''}
    <div class="msg-body">
      ${showAvatar ? `<div class="msg-author" data-user="${escapeAttr(m.user_id)}">${escapeHTML(m.display_name || m.username)}</div>` : ''}
      <div class="msg-bubble">
        <div class="msg-content">${escapeHTML(m.content || '').replace(/\n/g, '<br>')}</div>
        <div class="msg-time">${formatTime(m.created_at)}</div>
      </div>
    </div>
  `;

  el.querySelector('.msg-avatar')?.addEventListener('click', () => openProfile(m.user_id));
  el.querySelector('.msg-author')?.addEventListener('click', () => openProfile(m.user_id));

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
      el.addEventListener('click', () => openProfile(u.id));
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

/* ============ PROFILE ============ */
async function openProfile(userId) {
  try {
    const data = await api('/api/users?id=' + encodeURIComponent(userId));
    const u = data.user;
    const isMe = me && u.id === me.id;

    const joined = new Date(u.created_at).toLocaleDateString('en-GB', {
      year: 'numeric', month: 'short',
    });
    const roleText = u.role === 'owner' ? 'Owner' : u.role === 'admin' ? 'Admin' : 'Member';
    const roleClass = u.role === 'owner' ? 'owner' : u.role === 'admin' ? 'admin' : 'member';

    const coverStyle = u.cover
      ? `background-image:url('${escapeAttr(u.cover)}');`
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
      <div class="page-header">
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

    const box = document.getElementById('profileContent');
    box.innerHTML = html;
    showView('profile');

    box.querySelector('#profileBack').addEventListener('click', () => showView('chat'));
    box.querySelector('#profileEditBtn')?.addEventListener('click', openEdit);
  } catch (e) {
    toast(e.message, 'bad');
  }
}

/* ============ EDIT PROFILE ============ */
async function openEdit() {
  try {
    const data = await api('/api/users/me');
    const u = data.user;

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const userCdDays = Math.ceil(Math.max(0, 7 * DAY - (now - (u.username_changed_at || 0))) / DAY);
    const nameCdDays = Math.ceil(Math.max(0, 3 * DAY - (now - (u.name_changed_at || 0))) / DAY);

    const html = `
      <div class="page-header">
        <button class="icon-btn" id="backFromEdit">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
        </button>
        <h2>Edit Profile</h2>
      </div>

      <div class="edit-form">
        <div class="edit-preview">
          <div class="avatar" id="editPreviewAvatar"></div>
          <div class="edit-preview-info">
            <div class="edit-preview-name" id="editPreviewName">${escapeHTML(u.display_name || u.username)}</div>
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
          <label class="field-label">Avatar URL</label>
          <input type="url" class="field" id="editPicture" value="${escapeAttr(u.picture || '')}" placeholder="https://..." />
        </div>

        <div>
          <label class="field-label">Cover Image URL</label>
          <input type="url" class="field" id="editCover" value="${escapeAttr(u.cover || '')}" placeholder="https://..." />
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

    const box = document.getElementById('editContent');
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

    box.querySelector('#editName').addEventListener('input', () => { updatePreview(); updateCounts(); });
    box.querySelector('#editPicture').addEventListener('input', updatePreview);
    box.querySelector('#editBio').addEventListener('input', updateCounts);
    box.querySelector('#editUsername').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/[^a-z0-9_]/g, '').toLowerCase().slice(0, 8);
      updateCounts();
    });

    box.querySelector('#backFromEdit').addEventListener('click', () => showView('chat'));
    box.querySelector('#cancelEdit').addEventListener('click', () => showView('chat'));

    box.querySelector('#saveEdit').addEventListener('click', async () => {
      const btn = box.querySelector('#saveEdit');
      btn.disabled = true;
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
        btn.disabled = false;
      }
    });

    updatePreview();
    updateCounts();
  } catch (e) {
    toast(e.message, 'bad');
  }
}

/* Sidebar: My Profile */
document.getElementById('myProfileBtn')?.addEventListener('click', () => openProfile(me.id));

/* Logout */
document.getElementById('logoutBtn')?.addEventListener('click', () => {
  localStorage.removeItem('majlis_token');
  localStorage.removeItem('majlis_user');
  window.location.replace('/index.html');
});

/* ============ INIT ============ */
async function init() {
  /* Admin Panel button */
  if (adminPanelBtn && (me.isAdmin === true || me.role === 'admin' || me.role === 'owner')) {
    adminPanelBtn.classList.remove('hidden');
    adminPanelBtn.addEventListener('click', () => {
      window.location.href = '/admin';
    });
  }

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
