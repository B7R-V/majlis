const $ = (s, el = document) => el.querySelector(s);

const token = localStorage.getItem('majlis_token');
if (!token) window.location.href = '/';

let me = JSON.parse(localStorage.getItem('majlis_user') || 'null');
if (!me?.isAdmin) window.location.href = '/chat.html';

const usersList = $('#usersList');
const adminMessages = $('#adminMessages');
const searchUsers = $('#searchUsers');
const filterUsers = $('#filterUsers');
const toggleChatBtn = $('#toggleChatBtn');
let chatOpen = true;
let allUsers = [];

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
    if (r.status === 401) { localStorage.clear(); window.location.href = '/'; }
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

/* Theme */
const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);
$('#themeToggle')?.addEventListener('click', () => {
  const c = document.documentElement.getAttribute('data-theme');
  const n = c === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', n);
  localStorage.setItem('majlis_theme', n);
});

/* Escape */
function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(s) { return String(s ?? '').replace(/['"\\]/g, ''); }

/* Avatar */
function avatarHTML(picture, username) {
  if (picture) return `<div class="avatar" style="background-image:url('${escapeAttr(picture)}')"></div>`;
  const initial = (username || '?').trim().charAt(0).toUpperCase();
  return `<div class="avatar">${escapeHTML(initial)}</div>`;
}

/* Badges */
function badgeHTML(role, verified) {
  let html = '';
  if (role === 'owner') html += `<span class="badge owner"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg></span>`;
  else if (role === 'admin') html += `<span class="badge admin"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg></span>`;
  if (verified) html += `<span class="badge"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 2.4L18 3.5l.5 3.6L22 9l-2 3 2 3-3.5 1.9-.5 3.6-3.6-.9L12 22l-2.4-2.4L6 20.5l-.5-3.6L2 15l2-3-2-3 3.5-1.9L6 3.5l3.6.9L12 2zm-1.2 13.4l5.4-5.4-1.4-1.4-4 4-2-2-1.4 1.4 3.4 3.4z"/></svg></span>`;
  return html;
}

/* Load Data */
async function loadAll() {
  try {
    const [usersData, msgsData] = await Promise.all([
      api('/api/admin/users'),
      api('/api/admin/messages'),
    ]);

    allUsers = usersData.users;
    chatOpen = usersData.stats.chatOpen;
    toggleChatBtn.textContent = chatOpen ? 'إغلاق الشات' : 'فتح الشات';
    toggleChatBtn.classList.toggle('btn-ghost', !chatOpen);
    toggleChatBtn.classList.toggle('btn-primary', chatOpen);

    $('#statUsers').textContent = usersData.stats.users;
    $('#statMessages').textContent = usersData.stats.messages;
    $('#statAdmins').textContent = usersData.stats.admins;
    $('#statBanned').textContent = usersData.stats.banned;
    $('#statVerified').textContent = usersData.stats.verified;
    $('#statDeleted').textContent = usersData.stats.deletedMessages;

    renderUsers();
    renderMessages(msgsData.messages);
  } catch (e) {
    toast(e.message, 'bad');
  }
}

/* Render Users */
function renderUsers() {
  const q = searchUsers.value.trim().toLowerCase();
  const filter = filterUsers.value;

  let list = allUsers;
  if (q) list = list.filter(u => (u.username || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q));
  if (filter === 'banned') list = list.filter(u => u.banned);
  else if (filter === 'verified') list = list.filter(u => u.verified);
  else if (filter === 'admins') list = list.filter(u => u.role === 'admin' || u.role === 'owner');

  usersList.innerHTML = '';

  if (!list.length) {
    usersList.innerHTML = '<div class="empty-state">مفيش مستخدمين مطابقين</div>';
    return;
  }

  list.forEach(u => {
    const card = document.createElement('div');
    card.className = 'user-card' + (u.banned ? ' banned' : '');

    const tags = [];
    if (u.role === 'owner') tags.push('<span class="tag owner">مالك</span>');
    else if (u.role === 'admin') tags.push('<span class="tag admin">أدمن</span>');
    if (u.verified) tags.push('<span class="tag verified">موثق</span>');
    if (u.banned) tags.push('<span class="tag banned">محظور</span>');
    if (u.muted) tags.push('<span class="tag muted">مكتوم</span>');

    const isSelf = u.id === me.id;
    const isOwner = u.role === 'owner';
    const canEdit = !isSelf && !isOwner;

    let actionsHTML = '';
    if (canEdit) {
      actionsHTML += `<button class="user-action danger" data-action="ban" data-id="${escapeAttr(u.id)}" data-value="${u.banned ? 0 : 1}">${u.banned ? 'فك الحظر' : 'حظر'}</button>`;
      actionsHTML += `<button class="user-action" data-action="mute" data-id="${escapeAttr(u.id)}" data-value="${u.muted ? 0 : 1}">${u.muted ? 'فك الكتم' : 'كتم'}</button>`;
      if (me.role === 'owner') {
        actionsHTML += `<button class="user-action success" data-action="verify" data-id="${escapeAttr(u.id)}" data-value="${u.verified ? 0 : 1}">${u.verified ? 'شيل التوثيق' : 'توثيق'}</button>`;
        actionsHTML += `<button class="user-action" data-action="role" data-id="${escapeAttr(u.id)}" data-value="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'تنزيل' : 'ترقية'}</button>`;
      }
    }

    card.innerHTML = `
      ${avatarHTML(u.picture, u.username)}
      <div class="user-info-block">
        <div class="user-name-row">
          <span>${escapeHTML(u.username)}</span>
          ${badgeHTML(u.role, u.verified)}
        </div>
        <div class="user-email">${escapeHTML(u.email || '')}</div>
        <div class="user-tags">${tags.join('')}</div>
      </div>
      <div class="user-actions">${actionsHTML}</div>
    `;

    card.querySelectorAll('.user-action').forEach(btn => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        let value = btn.dataset.value;
        if (value === '0') value = false;
        else if (value === '1') value = true;
        try {
          btn.disabled = true;
          await api('/api/admin/action', {
            method: 'POST',
            body: JSON.stringify({ action, userId: id, value }),
          });
          toast('تم', 'ok');
          await loadAll();
        } catch (e) {
          toast(e.message, 'bad');
          btn.disabled = false;
        }
      });
    });

    usersList.appendChild(card);
  });
}

/* Render Messages */
function renderMessages(messages) {
  adminMessages.innerHTML = '';
  if (!messages.length) {
    adminMessages.innerHTML = '<div class="empty-state">مفيش رسائل</div>';
    return;
  }

  messages.forEach(m => {
    const el = document.createElement('div');
    el.className = 'admin-msg' + (m.is_deleted ? ' deleted' : '');

    const text = m.is_deleted ? 'تم حذف الرسالة' : escapeHTML(m.content || '').slice(0, 500);
    const time = new Date(m.created_at).toLocaleString('ar-EG');

    el.innerHTML = `
      ${avatarHTML(m.picture, m.username)}
      <div class="admin-msg-body">
        <div class="admin-msg-name">${escapeHTML(m.username)}</div>
        <div class="admin-msg-text">${text}</div>
        <div class="admin-msg-time">${time}</div>
      </div>
      ${!m.is_deleted ? `<button class="user-action danger" data-del="${escapeAttr(m.id)}">حذف</button>` : ''}
    `;

    el.querySelector('[data-del]')?.addEventListener('click', async (e) => {
      const id = e.target.dataset.del;
      try {
        e.target.disabled = true;
        await api('/api/messages/' + encodeURIComponent(id), { method: 'DELETE' });
        toast('تم الحذف', 'ok');
        await loadAll();
      } catch (err) {
        toast(err.message, 'bad');
        e.target.disabled = false;
      }
    });

    adminMessages.appendChild(el);
  });
}

/* Controls */
toggleChatBtn?.addEventListener('click', async () => {
  try {
    const data = await api('/api/admin/messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'toggle_chat' }),
    });
    chatOpen = data.chatOpen;
    toggleChatBtn.textContent = chatOpen ? 'إغلاق الشات' : 'فتح الشات';
    toggleChatBtn.classList.toggle('btn-ghost', !chatOpen);
    toggleChatBtn.classList.toggle('btn-primary', chatOpen);
    toast(chatOpen ? 'تم فتح الشات' : 'تم إغلاق الشات', 'ok');
  } catch (e) {
    toast(e.message, 'bad');
  }
});

$('#clearDeletedBtn')?.addEventListener('click', async () => {
  if (!confirm('متأكد إنك عايز تمسح الرسائل المحذوفة نهائياً؟')) return;
  try {
    await api('/api/admin/messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'clear_deleted' }),
    });
    toast('تم المسح', 'ok');
    await loadAll();
  } catch (e) {
    toast(e.message, 'bad');
  }
});

$('#refreshBtn')?.addEventListener('click', () => loadAll());

/* Tabs */
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const name = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    const tabs = document.querySelector('.tabs');
    tabs.dataset.active = name;
    $('#usersPanel').classList.toggle('hidden', name !== 'users');
    $('#messagesPanel').classList.toggle('hidden', name !== 'messages');
  });
});

/* Search / Filter */
let searchTimer;
searchUsers?.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderUsers, 200);
});
filterUsers?.addEventListener('change', renderUsers);

/* Init */
loadAll();
setInterval(loadAll, 15000);
