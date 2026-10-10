const $ = (s, el = document) => el.querySelector(s);

const token = localStorage.getItem('majlis_token');
if (!token) { window.location.href = '/'; }

let me = null;
try {
  const stored = localStorage.getItem('majlis_user');
  if (stored) {
    const parsed = JSON.parse(stored);
    if (parsed && typeof parsed === 'object' && parsed.id) me = parsed;
  }
} catch (e) { me = null; }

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
const editModal = $('#editModal');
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
      throw new Error('انتهت الجلسة');
    }
    if (!r.ok || !data.ok) throw new Error(data.error || 'خطأ');
    return data;
  });

const toastEl = $('#toast');
let toastTimer;
function toast(msg, type = '') {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
}

const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);
$('#themeToggle')?.addEventListener('click', () => {
  const c = document.documentElement.getAttribute('data-theme');
  const n = c === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', n);
  localStorage.setItem('majlis_theme', n);
});

const BADGE_SVG = {
  owner: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>',
  admin: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg>',
  verified: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 2.4L18 3.5l.5 3.6L22 9l-2 3 2 3-3.5 1.9-.5 3.6-3.6-.9L12 22l-2.4-2.4L6 20.5l-.5-3.6L2 15l2-3-2-3 3.5-1.9L6 3.5l3.6.9L12 2zm-1.2 13.4l5.4-5.4-1.4-1.4-4 4-2-2-1.4 1.4 3.4 3.4z"/></svg>',
};

function badgesFor(u) {
  if (!u) return '';
  let h = '';
  if (u.role === 'owner') h += `<span class="badge owner" data-tip="مالك">${BADGE_SVG.owner}</span>`;
  else if (u.role === 'admin') h += `<span class="badge admin" data-tip="أدمن">${BADGE_SVG.admin}</span>`;
  if (u.verified) h += `<span class="badge verified" data-tip="موثق">${BADGE_SVG.verified}</span>`;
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
  if (!u) return 'مستخدم';
  return u.display_name || u.username || 'مستخدم';
}

function attachBadgeClick(scope) {
  scope.querySelectorAll('.badge').forEach(b => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      b.classList.add('tip-open');
      document.querySelectorAll('.badge.tip-open').forEach(x => {
        if (x !== b) x.classList.remove('tip-open');
      });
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

  const isOwn = m.user_id === me.id;
  const el = document.createElement('div');
  el.className = 'msg' + (isOwn ? ' own' : '') + (m.is_deleted ? ' msg-deleted' : '');
  el.dataset.id = m.id;
  el.dataset.ts = m.created_at;

  const parent = m.reply_to ? messageMap.get(m.reply_to) : null;
  const replyHTML = parent ? `
    <div class="msg-reply-preview" data-jump="${escapeAttr(parent.id)}">
      <span class="reply-name">${escapeHTML(displayNameOf(parent))}</span>
      <span class="reply-text">${escapeHTML((parent.content || '').slice(0, 60))}</span>
    </div>` : '';

  const authorHTML = !isOwn && m.username ? `
    <div class="msg-author" data-user="${escapeAttr(m.user_id)}">
      ${avatarHTML(m.picture, m.display_name || m.username, 'msg-avatar')}
      <span class="msg-author-name">${escapeHTML(m.display_name || m.username)}</span>
      ${badgesFor(m)}
    </div>` : '';

  el.innerHTML = `
    <div class="msg-swipe">
      <div class="msg-swipe-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 17l-5-5 5-5M4 12h16"/></svg>
      </div>
      <div class="msg-bubble">
        ${authorHTML}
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
  el.querySelector('.msg-bubble')?.addEventListener('click', (e) => {
    if (e.target.closest('.badge') || e.target.closest('.msg-author') || e.target.closest('.msg-reply-preview')) return;
    openProfile(m.user_id);
  });
  el.querySelector('.msg-reply-preview')?.addEventListener('click', (e) => {
    e.stopPropagation();
    scrollToMsg(m.reply_to);
  });

  attachBadgeClick(el);
  attachSwipe(el.querySelector('.msg-swipe'), m);

  messagesEl.appendChild(el);
  messageMap.set(m.id, m);
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function attachSwipe(el, m) {
  if (!el) return;
  let startX = 0, startY = 0, curX = 0, active = false, decided = false, horizontal = false;
  const TH = 55;

  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || m.is_deleted) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    curX = 0; active = true; decided = false; horizontal = false;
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
    curX = Math.min(delta, 80);
    el.style.transform = `translateX(${dir * curX}px)`;
    el.parentElement.classList.toggle('swiping', curX > TH);
  }, { passive: true });

  el.addEventListener('touchend', () => {
    if (!active) return;
    active = false;
    el.style.transition = '';
    el.style.transform = '';
    el.parentElement.classList.remove('swiping');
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

    sortMessagesDOM();

    if (data.messages.length) {
      lastTimestamp = Math.max(...data.messages.map(x => x.created_at), lastTimestamp);
      scrollToBottom();
    }
  } catch (e) { console.error('poll error:', e.message); }
}

function updateChatLock() {
  if (!chatOpen && !me.isAdmin) {
    input.disabled = true;
    sendBtn.disabled = true;
    input.placeholder = 'الشات مغلق';
  } else {
    input.disabled = false;
    sendBtn.disabled = false;
    input.placeholder = 'اكتب رسالتك...';
  }
}

composer?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const content = input.value.trim();
  if (!content) return;
  sendBtn.disabled = true;
  try {
    const body = { content };
    if (replyTarget) body.reply_to = replyTarget.id;
    const data = await api('/api/messages', { method: 'POST', body: JSON.stringify(body) });
    input.value = '';
    input.style.height = 'auto';
    replyTarget = null;
    replyBar.classList.add('hidden');
    if (data.message.created_at > lastTimestamp) lastTimestamp = data.message.created_at;
    renderMessage(data.message);
    sortMessagesDOM();
    scrollToBottom();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    sendBtn.disabled = false;
  }
});

input?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); composer.requestSubmit(); }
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

async function openProfile(userId) {
  try {
    const data = await api('/api/users?id=' + encodeURIComponent(userId));
    const u = data.user;

    const joined = new Date(u.created_at).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long' });
    const roleText = u.role === 'owner' ? 'المالك' : u.role === 'admin' ? 'أدمن' : 'عضو';

    const coverHTML = u.cover
      ? `<div class="profile-cover" style="background-image:url('${escapeAttr(u.cover)}'); background-size:cover; background-position:center;"></div>`
      : `<div class="profile-cover"></div>`;

    const html = `
      <button class="modal-close" data-close-profile>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
      </button>
      ${coverHTML}
      <div class="profile-header">
        ${avatarHTML(u.picture, u.display_name || u.username, 'avatar avatar-lg')}
        <h3 class="profile-name">
          <span>${escapeHTML(u.display_name || u.username)}</span>
          ${badgesFor(u)}
        </h3>
        <div class="profile-username">@${escapeHTML(u.username)}</div>
        <div class="profile-meta">${roleText} • انضم ${joined}</div>
      </div>
      <div class="profile-bio">${u.bio ? escapeHTML(u.bio) : ''}</div>
    `;

    const inner = $('#profileModalInner');
    inner.innerHTML = html;
    attachBadgeClick(inner);
    inner.querySelector('[data-close-profile]')?.addEventListener('click', closeProfile);

    profileModal.classList.remove('hidden');
  } catch (e) { toast(e.message, 'bad'); }
}

function closeProfile() { profileModal.classList.add('hidden'); }
profileModal?.addEventListener('click', (e) => { if (e.target === profileModal) closeProfile(); });

$('#editProfileBtn')?.addEventListener('click', async () => {
  try {
    const data = await api('/api/users/me');
    const u = data.user;

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const userCd = Math.max(0, 7 * DAY - (now - u.username_changed_at));
    const nameCd = Math.max(0, 3 * DAY - (now - u.name_changed_at));
    const userCdDays = Math.ceil(userCd / DAY);
    const nameCdDays = Math.ceil(nameCd / DAY);

    const inner = $('#editModalInner');
    inner.innerHTML = `
      <h3 class="modal-title">تعديل الملف الشخصي</h3>

      <label class="field-label">اليوزر (@) ${userCdDays > 0 ? `<span class="field-note">مقفول ${userCdDays} يوم</span>` : ''}</label>
      <input class="field" id="editUsername" type="text" value="${escapeAttr(u.username)}" ${userCdDays > 0 ? 'disabled' : ''} maxlength="20" placeholder="username" />
      <div class="field-hint">إنجليزي وأرقام و _ فقط، 3-20 حرف</div>

      <label class="field-label">الاسم الظاهر ${nameCdDays > 0 ? `<span class="field-note">مقفول ${nameCdDays} يوم</span>` : ''}</label>
      <input class="field" id="editName" type="text" value="${escapeAttr(u.display_name || u.username)}" ${nameCdDays > 0 ? 'disabled' : ''} maxlength="30" />

      <label class="field-label">رابط الصورة الشخصية</label>
      <input class="field" id="editPicture" type="url" value="${escapeAttr(u.picture || '')}" placeholder="https://..." />

      <label class="field-label">رابط صورة الغلاف</label>
      <input class="field" id="editCover" type="url" value="${escapeAttr(u.cover || '')}" placeholder="https://..." />

      <label class="field-label">النبذة</label>
      <textarea class="field" id="editBio" maxlength="300" rows="3">${escapeHTML(u.bio || '')}</textarea>

      <div class="modal-actions">
        <button class="btn-ghost" id="cancelEdit">إلغاء</button>
        <button class="btn-primary" id="saveEdit">حفظ</button>
      </div>
    `;

    inner.querySelector('#cancelEdit').addEventListener('click', () => editModal.classList.add('hidden'));
    inner.querySelector('#saveEdit').addEventListener('click', async () => {
      const body = {
        username: inner.querySelector('#editUsername').value.trim(),
        display_name: inner.querySelector('#editName').value.trim(),
        picture: inner.querySelector('#editPicture').value.trim(),
        cover: inner.querySelector('#editCover').value.trim(),
        bio: inner.querySelector('#editBio').value.trim(),
      };
      try {
        await api('/api/users/me', { method: 'POST', body: JSON.stringify(body) });
        toast('تم الحفظ', 'ok');
        editModal.classList.add('hidden');
        me = await api('/api/users/me').then(d => d.user);
        localStorage.setItem('majlis_user', JSON.stringify(me));
        renderSidebarUser();
        await pollOnline();
      } catch (e) {
        toast(e.message, 'bad');
      }
    });

    editModal.classList.remove('hidden');
  } catch (e) { toast(e.message, 'bad'); }
});

editModal?.addEventListener('click', (e) => { if (e.target === editModal) editModal.classList.add('hidden'); });

function renderSidebarUser() {
  const box = $('#sidebarUser');
  if (!box || !me) return;
  box.innerHTML = `
    ${avatarHTML(me.picture, me.display_name || me.username)}
    <div class="user-info">
      <div class="user-name">
        <span>${escapeHTML(me.display_name || me.username || 'مستخدم')}</span>
        ${badgesFor(me)}
      </div>
      <div class="user-status"><span class="live-dot"></span><span>متصل</span></div>
    </div>
  `;
  attachBadgeClick(box);
  box.addEventListener('click', () => openProfile(me.id));
}

menuBtn?.addEventListener('click', () => { sidebar.classList.add('open'); sidebarBackdrop.classList.add('show'); });
sidebarClose?.addEventListener('click', closeSidebar);
sidebarBackdrop?.addEventListener('click', closeSidebar);
function closeSidebar() { sidebar.classList.remove('open'); sidebarBackdrop.classList.remove('show'); }

$('#logoutBtn')?.addEventListener('click', () => { 
  localStorage.removeItem('majlis_token');
  localStorage.removeItem('majlis_user');
  window.location.href = '/'; 
});

async function init() {
  if (!me || !me.id) {
    try {
      const data = await api('/api/users/me');
      me = data.user;
      localStorage.setItem('majlis_user', JSON.stringify(me));
    } catch (e) {
      console.error('init me error:', e.message);
      localStorage.removeItem('majlis_token');
      localStorage.removeItem('majlis_user');
      window.location.href = '/';
      return;
    }
  }

  if (me.isAdmin) {
    adminPanelBtn?.classList.remove('hidden');
    adminPanelBtn?.addEventListener('click', () => { window.location.href = '/admin.html'; });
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
