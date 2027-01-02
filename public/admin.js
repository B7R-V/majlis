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
    fillBroadcastTargets();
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

/* ---------------------------------------------------------------- tickets */

let allTickets = [];

async function loadTickets() {
  const wrap = $('#adminTickets');
  if (!wrap) return;
  wrap.innerHTML = '<div class="empty-state">Loading…</div>';
  try {
    const d = await api('/api/admin/tickets');
    allTickets = d.tickets || [];
    renderTickets();
  } catch (e) {
    wrap.innerHTML = '<div class="empty-state">' + escapeHTML(e.message) + '</div>';
  }
}

function renderTickets() {
  const wrap = $('#adminTickets');
  if (!wrap) return;
  if (!allTickets.length) {
    wrap.innerHTML = '<div class="empty-state">No tickets</div>';
    return;
  }
  wrap.innerHTML = '';
  allTickets.forEach(t => {
    const row = document.createElement('div');
    row.className = 'ticket-row';
    const replied = t.status === 'replied';
    row.innerHTML = `
      <div class="ticket-main">
        <div class="ticket-top">
          <span class="ticket-id">#${escapeHTML(t.id)}</span>
          <span class="ticket-type">${escapeHTML(t.type || '')}</span>
          <span class="ticket-status ${replied ? 'replied' : 'pending'}">${replied ? 'REPLIED' : 'PENDING'}</span>
        </div>
        <div class="ticket-text">${escapeHTML((t.content || '').slice(0, 400))}</div>
        <div class="user-email">@${escapeHTML(t.username || '')}${t.display_name ? ' • ' + escapeHTML(t.display_name) : ''}</div>
        ${t.reply ? `<div class="ticket-reply-text">${escapeHTML(t.reply)}</div>` : ''}
        <div class="ticket-form">
          <input class="field" data-reply="${escapeAttr(t.id)}" placeholder="${replied ? 'Reply again…' : 'Write a reply…'}">
          <button class="user-action success" data-send="${escapeAttr(t.id)}">Reply</button>
        </div>
      </div>
    `;
    const input = row.querySelector('[data-reply]');
    const btn = row.querySelector('[data-send]');
    btn.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) return;
      btn.disabled = true;
      try {
        await api('/api/admin/tickets', { method: 'POST', body: JSON.stringify({ ticketId: t.id, reply: text }) });
        toast('Replied', 'ok');
        await loadTickets();
      } catch (e) {
        toast(e.message, 'bad');
        btn.disabled = false;
      }
    });
    wrap.appendChild(row);
  });
}

/* ---------------------------------------------------------------- channels */

async function loadChannels() {
  const wrap = $('#adminChannels');
  if (!wrap) return;
  wrap.innerHTML = '<div class="empty-state">Loading…</div>';
  try {
    const d = await api('/api/admin/rooms?all=1');
    const rooms = d.rooms || [];
    const pending = rooms.filter(r => r.status === 'pending');
    const live = rooms.filter(r => r.status !== 'pending' && !r.banned);
    const banned = rooms.filter(r => r.banned);
    if (!rooms.length) { wrap.innerHTML = '<div class="empty-state">No rooms yet</div>'; return; }

    const row = (r) => {
      const tag = r.banned ? '<span class="ticket-status danger">BANNED</span>'
        : (r.status === 'pending' ? '<span class="ticket-status pending">PENDING</span>'
          : '<span class="ticket-status replied">LIVE</span>');
      const actions = r.status === 'pending'
        ? `<button class="user-action success" data-ok="${escapeAttr(r.id)}">Approve</button>
           <button class="user-action danger" data-no="${escapeAttr(r.id)}">Reject</button>`
        : (r.banned
          ? `<button class="user-action" data-unban="${escapeAttr(r.id)}">Unban</button>`
          : `<button class="user-action danger" data-ban="${escapeAttr(r.id)}">Ban</button>`);
      return `<div class="ch-row">
        <div class="ch-main">
          <span class="ch-kind">${escapeHTML(r.kind)}</span>
          <span class="ch-name">${escapeHTML(r.name)}</span>
          <span class="ch-owner">@${escapeHTML(r.username || 'system')}${r.picture ? ' · image' : ''}</span>
        </div>
        ${tag}
        <div class="ch-actions">${actions}</div>
      </div>`;
    };

    const section = (label, list) => list.length
      ? `<div class="ch-group-label">${label} <span>${list.length}</span></div>` + list.map(row).join('')
      : '';

    wrap.innerHTML = section('Waiting for approval', pending) + section('Blocked', banned) + section('Live', live);

    wrap.querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', () => decideChannel(b.dataset.ok, 'approve')));
    wrap.querySelectorAll('[data-no]').forEach(b => b.addEventListener('click', () => decideChannel(b.dataset.no, 'reject')));
    wrap.querySelectorAll('[data-ban]').forEach(b => b.addEventListener('click', () => decideChannel(b.dataset.ban, 'ban')));
    wrap.querySelectorAll('[data-unban]').forEach(b => b.addEventListener('click', () => decideChannel(b.dataset.unban, 'unban')));
  } catch (e) {
    wrap.innerHTML = '<div class="empty-state">' + escapeHTML(e.message) + '</div>';
  }
}

async function createChannel() {
  const input = $('#newChannelName');
  const btn = $('#newChannelBtn');
  const name = (input && input.value || '').trim();
  if (!name) { toast('Name required', 'bad'); return; }
  if (btn) btn.disabled = true;
  try {
    await api('/api/rooms', { method: 'POST', body: JSON.stringify({ kind: 'channel', name }) });
    if (input) input.value = '';
    toast('Channel created', 'ok');
    await loadChannels();
  } catch (e) { toast(e.message, 'bad'); }
  if (btn) btn.disabled = false;
}

async function decideChannel(roomId, action) {
  try {
    await api('/api/admin/rooms', { method: 'POST', body: JSON.stringify({ roomId, action }) });
    const labels = { approve: 'Approved', reject: 'Rejected', ban: 'Blocked', unban: 'Unblocked' };
    toast(labels[action] || 'Done', 'ok');
    await loadChannels();
  } catch (e) { toast(e.message, 'bad'); }
}

/* ---------------------------------------------------------------- bot */

const AUTO_LABELS = {
  welcome: 'welcome',
  ticket_created: 'ticket opened',
  ticket_replied: 'ticket answered',
  points_added: 'points added',
  verified: 'verified'
};

let botCfg = null;

async function loadBot() {
  try {
    const d = await api('/api/bot/config');
    botCfg = d.config || { welcome: '', canned: [], auto: {} };
    renderBot();
    fillBroadcastTargets();
  } catch (e) {
    toast(e.message, 'bad');
  }
}

function renderBot() {
  const w = $('#botWelcome');
  if (w) w.value = botCfg.welcome || '';

  const list = $('#botCanned');
  if (list) {
    list.innerHTML = '';
    (botCfg.canned || []).forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'canned-row';
      row.innerHTML = `
        <input class="field" data-q="${i}" placeholder="Question" value="${escapeAttr(c.q)}">
        <input class="field" data-a="${i}" placeholder="Answer" value="${escapeAttr(c.a)}">
        <button class="canned-del" type="button" data-del="${i}">×</button>
      `;
      row.querySelector('[data-del]').addEventListener('click', () => {
        botCfg.canned.splice(i, 1);
        renderBot();
      });
      row.querySelector('[data-q]').addEventListener('input', e => { botCfg.canned[i].q = e.target.value; });
      row.querySelector('[data-a]').addEventListener('input', e => { botCfg.canned[i].a = e.target.value; });
      list.appendChild(row);
    });
  }

  const auto = $('#botAuto');
  if (auto) {
    auto.innerHTML = '';
    Object.keys(AUTO_LABELS).forEach(k => {
      const row = document.createElement('div');
      row.className = 'auto-row';
      row.innerHTML = `<span>${AUTO_LABELS[k]}</span><input class="field" data-auto="${k}" value="${escapeAttr((botCfg.auto || {})[k] || '')}">`;
      row.querySelector('input').addEventListener('input', e => {
        botCfg.auto = botCfg.auto || {};
        botCfg.auto[k] = e.target.value;
      });
      auto.appendChild(row);
    });
  }
}

function fillBroadcastTargets() {
  const sel = $('#bcTarget');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="everyone">Everyone</option>' +
    allUsers.map(u => `<option value="${escapeAttr(u.id)}">${escapeHTML(u.display_name || u.username)}</option>`).join('');
  if (current) sel.value = current;
}

$('#botAddCanned')?.addEventListener('click', () => {
  botCfg.canned = botCfg.canned || [];
  botCfg.canned.push({ q: '', a: '' });
  renderBot();
});

$('#botSave')?.addEventListener('click', async (e) => {
  e.target.disabled = true;
  try {
    botCfg.welcome = ($('#botWelcome') || {}).value || '';
    await api('/api/bot/config', { method: 'POST', body: JSON.stringify(botCfg) });
    toast('Bot saved', 'ok');
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    e.target.disabled = false;
  }
});

$('#bcSend')?.addEventListener('click', async (e) => {
  const sel = $('#bcTarget');
  const txt = $('#bcText');
  const content = (txt.value || '').trim();
  if (!content) { toast('Write something first', 'bad'); return; }
  e.target.disabled = true;
  try {
    const payload = sel.value === 'everyone' ? { everyone: true, content } : { userId: sel.value, content };
    const d = await api('/api/admin/broadcast', { method: 'POST', body: JSON.stringify(payload) });
    toast('Sent to ' + (d.sent || 1), 'ok');
    txt.value = '';
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    e.target.disabled = false;
  }
});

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

const newChannelBtn = document.getElementById('newChannelBtn');
if (newChannelBtn) newChannelBtn.addEventListener('click', createChannel);
const newChannelName = document.getElementById('newChannelName');
if (newChannelName) newChannelName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); createChannel(); } });

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const name = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelector('.tabs').dataset.active = name;
    ['users', 'messages', 'tickets', 'channels', 'bot'].forEach(n => {
      const panel = document.getElementById(n + 'Panel');
      if (panel) panel.classList.toggle('hidden', n !== name);
    });
    if (name === 'tickets') loadTickets();
    if (name === 'channels') loadChannels();
    if (name === 'bot') loadBot();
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
