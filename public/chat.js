const $ = (s, el = document) => el.querySelector(s);

const token = localStorage.getItem('majlis_token');
if (!token) window.location.href = '/';

let me = JSON.parse(localStorage.getItem('majlis_user') || 'null');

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
const sidebarBackdrop = $('#sidebarBackdrop');
const menuBtn = $('#menuBtn');
const sidebarClose = $('#sidebarClose');
const profileModal = $('#profileModal');
const profileAvatar = $('#profileAvatar');
const profileName = $('#profileName');
const profileBadge = $('#profileBadge');
const profileBio = $('#profileBio');
const profileMeta = $('#profileMeta');
const profileActions = $('#profileActions');
const editModal = $('#editModal');
const editBio = $('#editBio');
const editPicture = $('#editPicture');
const adminPanelBtn = $('#adminPanelBtn');
const chatLocked = $('#chatLocked');
const messagesEmpty = $('#messagesEmpty');

let lastTimestamp = 0;
let replyTarget = null;
let pollTimer = null;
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
      throw new Error('انتهت الجلسة');
    }
    if (!r.ok || !data.ok) throw new Error(data.error || 'خطأ');
    return data;
  });

/* ===== Toast ===== */
const toastEl = $('#toast');
let toastTimer;
function toast(msg, type = '') {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
}

/* ===== Theme ===== */
const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);
$('#themeToggle')?.addEventListener('click', () => {
  const c = document.documentElement.getAttribute('data-theme');
  const n = c === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', n);
  localStorage.setItem('majlis_theme', n);
});

/* ===== Badges ===== */
function badgeHTML(role, verified) {
  let html = '';
  if (role === 'owner') {
    html += `<span class="badge owner" title="مالك"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg></span>`;
  } else if (role === 'admin') {
    html += `<span class="badge admin" title="أدمن"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg></span>`;
  }
  if (verified) {
    html += `<span class="badge" title="موثق"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 2.4L18 3.5l.5 3.6L22 9l-2 3 2 3-3.5 1.9-.5 3.6-3.6-.9L12 22l-2.4-2.4L6 20.5l-.5-3.6L2 15l2-3-2-3 3.5-1.9L6 3.5l3.6.9L12 2zm-1.2 13.4l5.4-5.4-1.4-1.4-4 4-2-2-1.4 1.4 3.4 3.4z"/></svg></span>`;
  }
  return html;
}

function avatarHTML(picture, username, cls = 'avatar') {
  if (picture) {
    return `<div class="${cls}" style="background-image:url('${escapeAttr(picture)}')"></div>`;
  }
  const initial = (username || '?').trim().charAt(0).toUpperCase();
  return `<div class="${cls}">${escapeHTML(initial)}</div>`;
}

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(s) {
  return String(s).replace(/['"\\]/g, '');
}

/* ===== Render Message ===== */
function renderMessage(m, prepend = false) {
  if (messageMap.has(m.id)) return;

  const el = document.createElement('div');
  el.className = 'msg' + (m.user_id === me.id ? ' own' : '');
  if (m.is_deleted) el.classList.add('msg-deleted');
  el.dataset.id = m.id;
  el.dataset.userId = m.user_id;
  el.dataset.username = m.username;
  el.dataset.content = m.content || '';

  const replyHTML = m.reply_to ? renderReplyPreview(m.reply_to) : '';

  el.innerHTML = `
    <div class="msg-swipe">
      <div class="msg-swipe-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 17l-5-5 5-5M4 12h16"/></svg>
      </div>
      <div class="msg-bubble">
        ${!m.user_id.startsWith('admin:') && m.username ? `<div class="msg-author">${escapeHTML(m.username)}${badgeHTML(m.role, m.verified)}</div>` : ''}
        ${replyHTML}
        <div class="msg-content">${m.is_deleted ? 'تم حذف الرسالة' : escapeHTML(m.content || '').replace(/\n/g, '<br>')}</div>
        <div class="msg-time">${formatTime(m.created_at)}</div>
      </div>
    </div>
  `;

  el.querySelector('.msg-author')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openProfile(m.user_id);
  });
  el.querySelector('.msg-swipe-icon')?.addEventListener('click', (e) => {
    e.stopPropagation();
    startReply(m);
  });
  el.querySelector('.msg-bubble')?.addEventListener('click', () => {
    if (m.is_deleted) return;
    openProfile(m.user_id);
  });

  attachSwipe(el.querySelector('.msg-swipe'), m);

  if (prepend) {
    messagesEl.insertBefore(el, messagesEl.firstChild);
  } else {
    messagesEl.appendChild(el);
  }

  messageMap.set(m.id, m);
  messagesEmpty?.classList.add('hidden');
}

function renderReplyPreview(replyId) {
  const parent = messageMap.get(replyId);
  if (!parent) return '';
  const t = parent.is_deleted ? 'رسالة محذوفة' : (parent.content || '').slice(0, 60);
  return `<div class="msg-reply-preview" data-reply="${escapeAttr(replyId)}">
    <span class="reply-name">${escapeHTML(parent.username || 'مستخدم')}</span>
    <span class="reply-text">${escapeHTML(t)}</span>
  </div>`;
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

/* ===== Swipe Reply ===== */
function attachSwipe(el, m) {
  let startX = 0, startY = 0, currentX = 0;
  let active = false, decided = false, horizontal = false;
  const THRESHOLD = 55;

  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    currentX = 0;
    active = true;
    decided = false;
    horizontal = false;
    el.style.transition = 'none';
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    if (!active || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;

    if (!decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      horizontal = Math.abs(dx) > Math.abs(dy);
      decided = true;
    }
    if (!horizontal) return;

    const own = m.user_id === me.id;
    const dir = own ? 1 : -1;
    const delta = dx * dir;
    if (delta < 0) return;

    currentX = Math.min(delta, 80);
    el.style.transform = `translateX(${dir * currentX}px)`;
    el.parentElement.classList.toggle('swiping', currentX > THRESHOLD);
  }, { passive: true });

  el.addEventListener('touchend', () => {
    if (!active) return;
    active = false;
    el.style.transition = '';
    el.style.transform = '';
    el.parentElement.classList.remove('swiping');
    if (currentX > THRESHOLD) startReply(m);
  });
}

/* ===== Reply ===== */
function startReply(m) {
  if (m.is_deleted) return;
  if (m.user_id === me.id && !m.content) return;
  replyTarget = m;
  replyName.textContent = m.username || 'مستخدم';
  replyText.textContent = (m.content || '').slice(0, 80);
  replyBar.classList.remove('hidden');
  input.focus();
}

cancelReply?.addEventListener('click', () => {
  replyTarget = null;
  replyBar.classList.add('hidden');
});

/* ===== Poll ===== */
async function pollMessages() {
  try {
    const url = lastTimestamp > 0
      ? `/api/messages?after=${lastTimestamp}`
      : '/api/messages?limit=50';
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

    if (data.messages.length) {
      lastTimestamp = data.messages[data.messages.length - 1].created_at;
      scrollToBottom();
    }
  } catch (e) {
    console.error('poll error:', e.message);
  }
}

function updateChatLock() {
  if (!chatOpen && !me.isAdmin) {
    input.disabled = true;
    sendBtn.disabled = true;
    input.placeholder = 'الشات مغلق';
    chatLocked.classList.remove('hidden');
  } else {
    input.disabled = false;
    sendBtn.disabled = false;
    input.placeholder = 'اكتب رسالتك...';
    chatLocked.classList.add('hidden');
  }
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  });
}

/* ===== Send ===== */
composer?.addEventListener('submit', async (e) => {
  e.preventDefault();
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

    input.value = '';
    input.style.height = 'auto';
    replyTarget = null;
    replyBar.classList.add('hidden');

    lastTimestamp = data.message.created_at;
    renderMessage(data.message);
    scrollToBottom();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    sendBtn.disabled = false;
  }
});

input?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    composer.requestSubmit();
  }
});

input?.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
});

/* ===== Online Users ===== */
async function pollOnline() {
  try {
    const data = await api('/api/users?online=1');
    onlineCount.textContent = data.users.length;
    onlineList.innerHTML = '';

    data.users.forEach(u => {
      const el = document.createElement('div');
      el.className = 'online-user';
      const roleTag = u.role === 'owner' ? 'مالك' : u.role === 'admin' ? 'أدمن' : '';
      el.innerHTML = `
        ${avatarHTML(u.picture, u.username)}
        <div class="name">
          <span>${escapeHTML(u.username)}</span>
          ${badgeHTML(u.role, u.verified)}
          ${roleTag ? `<span class="role-tag">${roleTag}</span>` : ''}
        </div>
      `;
      el.addEventListener('click', () => openProfile(u.id));
      onlineList.appendChild(el);
    });
  } catch (e) {}
}

/* ===== Profile Modal ===== */
async function openProfile(userId) {
  try {
    const data = await api('/api/users?id=' + encodeURIComponent(userId));
    const u = data.user;

    profileAvatar.outerHTML = avatarHTML(u.picture, u.username, 'avatar avatar-lg').replace('class="avatar avatar-lg"', 'class="avatar avatar-lg" id="profileAvatar"');
    profileAvatar = $('#profileAvatar');

    profileName.textContent = u.username;
    profileBadge.innerHTML = badgeHTML(u.role, u.verified);
    profileBio.textContent = u.bio || '';

    const joined = new Date(u.created_at).toLocaleDateString('ar-EG', {
      year: 'numeric', month: 'long',
    });
    const roleText = u.role === 'owner' ? 'المالك' : u.role === 'admin' ? 'أدمن' : 'عضو';
    profileMeta.textContent = `${roleText} • انضم ${joined}`;

    profileActions.innerHTML = '';

    if (me.isAdmin && u.id !== me.id) {
      const banBtn = document.createElement('button');
      banBtn.className = 'action-row danger';
      banBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M4.93 4.93l14.14 14.14"/></svg> ${u.banned ? 'فك الحظر' : 'حظر'}`;
      banBtn.addEventListener('click', () => adminAction('ban', u.id, !u.banned));
      profileActions.appendChild(banBtn);

      if (me.role === 'owner') {
        const verifyBtn = document.createElement('button');
        verifyBtn.className = 'action-row success';
        verifyBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 12l2 2 4-4M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z"/></svg> ${u.verified ? 'شيل التوثيق' : 'توثيق'}`;
        verifyBtn.addEventListener('click', () => adminAction('verify', u.id, !u.verified));
        profileActions.appendChild(verifyBtn);

        const promoteBtn = document.createElement('button');
        promoteBtn.className = 'action-row';
        promoteBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg> ${u.role === 'admin' ? 'تنزيل لعضو' : 'ترقية لأدمن'}`;
        promoteBtn.addEventListener('click', () => adminAction('role', u.id, u.role === 'admin' ? 'user' : 'admin'));
        profileActions.appendChild(promoteBtn);
      }
    }

    profileModal.classList.remove('hidden');
  } catch (e) {
    toast(e.message, 'bad');
  }
}

function closeProfile() {
  profileModal.classList.add('hidden');
}

profileModal?.addEventListener('click', (e) => {
  if (e.target === profileModal) closeProfile();
});
$('#closeProfile')?.addEventListener('click', closeProfile);

/* ===== Admin Actions ===== */
async function adminAction(action, userId, value) {
  try {
    await api('/api/admin/action', {
      method: 'POST',
      body: JSON.stringify({ action, userId, value }),
    });
    toast('تم', 'ok');
    closeProfile();
    await pollMessages();
    await pollOnline();
  } catch (e) {
    toast(e.message, 'bad');
  }
}

/* ===== Edit Profile ===== */
$('#editProfileBtn')?.addEventListener('click', () => {
  editBio.value = me.bio || '';
  editPicture.value = me.picture || '';
  editModal.classList.remove('hidden');
});

editModal?.addEventListener('click', (e) => {
  if (e.target === editModal) editModal.classList.add('hidden');
});
$('#cancelEdit')?.addEventListener('click', () => editModal.classList.add('hidden'));

$('#saveEdit')?.addEventListener('click', async () => {
  try {
    await api('/api/users/me', {
      method: 'POST',
      body: JSON.stringify({
        bio: editBio.value.trim(),
        picture: editPicture.value.trim(),
      }),
    });
    me.bio = editBio.value.trim();
    me.picture = editPicture.value.trim();
    localStorage.setItem('majlis_user', JSON.stringify(me));
    renderSidebarUser();
    editModal.classList.add('hidden');
    toast('تم الحفظ', 'ok');
  } catch (e) {
    toast(e.message, 'bad');
  }
});

/* ===== Sidebar ===== */
function renderSidebarUser() {
  if (!me) return;
  $('#sidebarUser').innerHTML = `
    ${avatarHTML(me.picture, me.username)}
    <div class="user-info">
      <div class="user-name">
        <span>${escapeHTML(me.username)}</span>
        ${badgeHTML(me.role, me.verified)}
      </div>
      <div class="user-status"><span class="live-dot"></span><span>متصل</span></div>
    </div>
  `;
  $('#sidebarUser').addEventListener('click', () => openProfile(me.id));
}

menuBtn?.addEventListener('click', () => {
  sidebar.classList.add('open');
  sidebarBackdrop.classList.add('show');
});
sidebarClose?.addEventListener('click', closeSidebar);
sidebarBackdrop?.addEventListener('click', closeSidebar);

function closeSidebar() {
  sidebar.classList.remove('open');
  sidebarBackdrop.classList.remove('show');
}

if (me.isAdmin) {
  adminPanelBtn.classList.remove('hidden');
  adminPanelBtn.addEventListener('click', () => {
    window.location.href = '/admin.html';
  });
}

$('#logoutBtn')?.addEventListener('click', () => {
  localStorage.clear();
  window.location.href = '/';
});

/* ===== Init ===== */
async function init() {
  if (!me) {
    try {
      const data = await api('/api/users/me');
      me = data.user;
      localStorage.setItem('majlis_user', JSON.stringify(me));
    } catch (e) {
      localStorage.clear();
      window.location.href = '/';
      return;
    }
  }

  renderSidebarUser();
  await pollMessages();
  await pollOnline();
  scrollToBottom();

  pollTimer = setInterval(pollMessages, 3000);
  setInterval(pollOnline, 5000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    pollMessages();
    pollOnline();
  }
});

init();
