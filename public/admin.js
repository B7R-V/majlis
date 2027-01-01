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

if (!me || !me.id) {
  localStorage.clear();
  window.location.replace('/index.html');
  throw new Error('No user');
}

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

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(s) { return String(s ?? '').replace(/['"\\]/g, ''); }

function avatarHTML(picture, name) {
  if (picture) return `<div class="avatar" style="background-image:url('${escapeAttr(picture)}')"></div>`;
  const initial = (name || '?').trim().charAt(0).toUpperCase();
  return `<div class="avatar">${escapeHTML(initial)}</div>`;
}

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
    if (r.status === 403) {
      window.location.replace('/chat.html');
      throw new Error('Forbidden');
    }
    if (!r.ok || !data.ok) throw new Error(data.error || 'Error');
    return data;
  });

const usersList = $('#usersList');
const adminMessages = $('#adminMessages');
const searchUsers = $('#searchUsers');
const filterUsers = $('#filterUsers');
const toggleChatBtn = $('#toggleChatBtn');

let chatOpen = true;
let allUsers = [];
let allMessages = [];

async function loadAll() {
  try {
    const [usersData, msgsData] = await Promise.all([
      api('/api/admin/users'),
      api('/api/admin/messages'),
    ]);

    allUsers = usersData.users || [];
    allMessages = msgsData.messages || [];
    chatOpen = usersData.stats?.chatOpen ?? true;

    toggleChatBtn.textContent = chatOpen ? 'Close Chat' : 'Open Chat';
    toggleChatBtn.className = chatOpen ? 'btn-primary' : 'btn-ghost';

    const st = usersData.stats || {};
    $('#statUsers').textContent = st.users ?? 0;
    $('#statMessages').textContent = st.messages ?? 0;
    $('#statAdmins').textContent = st.admins ?? 0;
    $('#statBanned').textContent = st.banned ?? 0;
    $('#statVerified').textContent = st.verified ?? 0;
    $('#statDeleted').textContent = st.deletedMessages ?? 0;

    renderUsers();
    renderMessages();
  } catch (e) {
    if (e.message !== 'Forbidden') toast(e.message, 'bad');
  }
}

function renderUsers() {
  const q = searchUsers.value.trim().toLowerCase();
  const filter = filterUsers.value;

  let list = allUsers.slice();
  if (q) {
    list = list.filter(u =>
      (u.username || '').toLowerCase().includes(q) ||
      (u.display_name || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q)
    );
  }
  if (filter === 'banned') list = list.filter(u => u.banned);
  else if (filter === 'verified') list = list.filter(u => u.verified);
  else if (filter === 'admins') list = list.filter(u => u.role === 'admin' || u.role === 'owner');

  usersList.innerHTML = '';
  if (!list.length) {
    usersList.innerHTML = '<div class="empty-state">No users found</div>';
    return;
  }

  list.forEach(u => {
    const card = document.createElement('div');
    card.className = 'user-card' + (u.banned ? ' banned' : '');

    const tags = [];
    if (u.role === 'owner') tags.push('<span class="tag owner">Owner</span>');
    else if (u.role === 'admin') tags.push('<span class="tag admin">Admin</span>');
    if (u.verified) tags.push('<span class="tag verified">Verified</span>');
    if (u.banned) tags.push('<span class="tag banned">Banned</span>');
    if (u.muted) tags.push('<span class="tag muted">Muted</span>');

    const isSelf = u.id === me.id;
    const isOwner = u.role === 'owner';
    const canEdit = !isSelf && !isOwner;

    let actionsHTML = '';
    if (canEdit) {
      actionsHTML += `<button class="user-action points" data-a="points" data-id="${escapeAttr(u.id)}">+ Points</button>`;
      actionsHTML += `<button class="user-action danger" data-a="ban" data-id="${escapeAttr(u.id)}">${u.banned ? 'Unban' : 'Ban'}</button>`;
      actionsHTML += `<button class="user-action warn" data-a="mute" data-id="${escapeAttr(u.id)}">${u.muted ? 'Unmute' : 'Mute'}</button>`;
      if (me.role === 'owner') {
        actionsHTML += `<button class="user-action success" data-a="verify" data-id="${escapeAttr(u.id)}">${u.verified ? 'Unverify' : 'Verify'}</button>`;
        actionsHTML += `<button class="user-action" data-a="role" data-id="${escapeAttr(u.id)}">${u.role === 'admin' ? 'Demote' : 'Promote'}</button>`;
      }
    }

    card.innerHTML = `
      ${avatarHTML(u.picture, u.username)}
      <div class="user-info-block">
        <div class="user-name-row">
          <span>${escapeHTML(u.display_name || u.username)}</span>
          <span class="user-points">${Number(u.points || 0).toLocaleString()} pts</span>
        </div>
        <div class="user-email">@${escapeHTML(u.username)}${u.email ? ' • ' + escapeHTML(u.email) : ''}</div>
        <div class="user-tags">${tags.join('')}</div>
      </div>
      <div class="user-actions">${actionsHTML}</div>
    `;

    card.querySelectorAll('.user-action').forEach(btn => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.a;
        const id = btn.dataset.id;
        const u = allUsers.find(x => x.id === id);
        if (!u) return;

        if (action === 'points') { togglePointsForm(card, u); return; }

        let value;
        if (action === 'ban') value = !u.banned;
        else if (action === 'mute') value = !u.muted;
        else if (action === 'verify') value = !u.verified;
        else if (action === 'role') value = u.role === 'admin' ? 'user' : 'admin';

        try {
          btn.disabled = true;
          await api('/api/admin/action', {
            method: 'POST',
            body: JSON.stringify({ action, userId: id, value }),
          });
          toast('Done', 'ok');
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

function togglePointsForm(card, u) {
  const existing = card.querySelector('.points-form');
  if (existing) { existing.remove(); return; }

  const form = document.createElement('div');
  form.className = 'points-form';
  form.innerHTML = `
    <input class="points-input" type="number" min="1" step="1" value="100" inputmode="numeric" aria-label="Amount">
    <div class="points-quick">
      <button type="button" data-q="50">+50</button>
      <button type="button" data-q="100">+100</button>
      <button type="button" data-q="500">+500</button>
    </div>
    <button type="button" class="points-apply">Add points</button>
  `;

  const input = form.querySelector('.points-input');
  const apply = form.querySelector('.points-apply');

  form.querySelectorAll('[data-q]').forEach(b => {
    b.addEventListener('click', () => { input.value = b.dataset.q; input.focus(); });
  });

  apply.addEventListener('click', async () => {
    const amount = Math.floor(Number(input.value));
    if (!amount || amount < 1) { toast('Enter 1 or more', 'bad'); return; }
    apply.disabled = true;
    try {
      await api('/api/admin/action', {
        method: 'POST',
        body: JSON.stringify({ action: 'add_points', userId: u.id, value: amount }),
      });
      toast('+' + amount + ' to ' + (u.display_name || u.username), 'ok');
      await loadAll();
    } catch (e) {
      toast(e.message, 'bad');
      apply.disabled = false;
    }
  });

  card.appendChild(form);
  input.focus();
  input.select();
}

function renderMessages() {
  adminMessages.innerHTML = '';

  if (!allMessages.length) {
    adminMessages.innerHTML = '<div class="empty-state">No messages</div>';
    return;
  }

  allMessages.forEach(m => {
    const el = document.createElement('div');
    el.className = 'admin-msg' + (m.is_deleted ? ' deleted' : '');

    let text = '';
    if (m.is_deleted) {
      text = m.deleted_by === 'admin' ? '🚫 Removed by admin' : 'Deleted by author';
    } else {
      text = escapeHTML((m.content || '').slice(0, 500));
    }

    const time = new Date(m.created_at).toLocaleString('en-GB');

    el.innerHTML = `
      ${avatarHTML(m.picture, m.username)}
      <div class="admin-msg-body">
        <div class="admin-msg-name">${escapeHTML(m.username)}</div>
        <div class="admin-msg-text">${text}</div>
        <div class="admin-msg-time">${time}</div>
      </div>
      ${!m.is_deleted ? `<button class="user-action danger" data-del="${escapeAttr(m.id)}">Delete</button>` : ''}
    `;

    el.querySelector('[data-del]')?.addEventListener('click', async (e) => {
      const id = e.target.dataset.del;
      try {
        e.target.disabled = true;
        await api('/api/messages?id=' + encodeURIComponent(id), { method: 'DELETE' });
        toast('Deleted', 'ok');
        await loadAll();
      } catch (err) {
        toast(err.message, 'bad');
        e.target.disabled = false;
      }
    });

    adminMessages.appendChild(el);
  });
}

toggleChatBtn?.addEventListener('click', async () => {
  try {
    const data = await api('/api/admin/messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'toggle_chat' }),
    });
    chatOpen = data.chatOpen;
    toggleChatBtn.textContent = chatOpen ? 'Close Chat' : 'Open Chat';
    toggleChatBtn.className = chatOpen ? 'btn-primary' : 'btn-ghost';
    toast(chatOpen ? 'Chat opened' : 'Chat closed', 'ok');
  } catch (e) {
    toast(e.message, 'bad');
  }
});

$('#clearDeletedBtn')?.addEventListener('click', async () => {
  if (!confirm('Clear all deleted messages permanently?')) return;
  try {
    await api('/api/admin/messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'clear_deleted' }),
    });
    toast('Cleared', 'ok');
    await loadAll();
  } catch (e) {
    toast(e.message, 'bad');
  }
});

$('#refreshBtn')?.addEventListener('click', () => {
  loadAll();
  toast('Refreshed', 'ok');
});

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const name = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelector('.tabs').dataset.active = name;
    $('#usersPanel').classList.toggle('hidden', name !== 'users');
    $('#messagesPanel').classList.toggle('hidden', name !== 'messages');
  });
});

let searchTimer;
searchUsers?.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderUsers, 200);
});
filterUsers?.addEventListener('change', renderUsers);

/* Init with server-side auth check */
(async () => {
  try {
    const r = await fetch('/api/admin/users', {
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!r.ok) {
      window.location.replace('/chat.html');
      return;
    }
    document.getElementById('adminContent').style.visibility = 'visible';
    await loadAll();
    setInterval(loadAll, 10000);
  } catch (e) {
    window.location.replace('/chat.html');
  }
})();
