const $ = (s, el = document) => el.querySelector(s);

const token = localStorage.getItem('majlis_token');
if (!token) {
  window.location.replace('/');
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
  window.location.replace('/');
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
const replyBar = $('#replyBar');
const replyName = $('#replyName');
const replyText = $('#replyText');
const cancelReply = $('#cancelReply');
const chatClosedBanner = $('#chatClosedBanner');
const mutedBanner = $('#mutedBanner');
const typingBar = $('#typingBar');
const typingContent = $('#typingContent');

let lastTimestamp = 0;
let messageMap = new Map();
let lastOnlineIds = '';
let replyTarget = null;
let chatOpen = true;
let ablyClient = null;
let chatChannel = null;
let settingsChannel = null;
let userChannel = null;
let ablyConnected = false;

const typingUsers = new Map();
let myTypingActive = false;
let myTypingThrottleTimer = null;
let myTypingAfkTimer = null;

const TYPING_THROTTLE = 2000;
const TYPING_AFK_TIMEOUT = 7000;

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
      window.location.replace('/');
      throw new Error('Session expired');
    }
    if (r.status === 403 && data.error === 'You are banned') {
      showBanned();
      throw new Error('Banned');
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

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(s) { return String(s ?? '').replace(/['"\\]/g, ''); }

function isVideoMedia(url) {
  if (!url) return false;
  if (url.startsWith('data:video/')) return true;
  return /\.(mp4|webm|mov|ogv)(\?|#|$)/i.test(url);
}

function avatarHTML(picture, name, cls = 'avatar') {
  if (picture) {
    if (isVideoMedia(picture)) {
      return `<div class="${cls}" style="background:#000;">
        <video src="${escapeAttr(picture)}" autoplay loop muted playsinline></video>
      </div>`;
    }
    return `<div class="${cls}" style="background-image:url('${escapeAttr(picture)}')"></div>`;
  }
  const initial = (name || '?').toString().trim().charAt(0).toUpperCase() || '?';
  return `<div class="${cls}">${escapeHTML(initial)}</div>`;
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function isAtBottom() {
  return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
}

function showBanned() {
  closeSidebar();
  ['chatView', 'profileView', 'editView'].forEach(id => {
    document.getElementById(id)?.classList.add('hidden');
  });
  document.getElementById('bannedView')?.classList.remove('hidden');
}

const BADGE_SVG = {
  owner: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>',
  admin: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg>',
  verified: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 2.4L18 3.5l.5 3.6L22 9l-2 3 2 3-3.5 1.9-.5 3.6-3.6-.9L12 22l-2.4-2.4L6 20.5l-.5-3.6L2 15l2-3-2-3 3.5-1.9L6 3.5l3.6.9L12 2zm-1.2 13.4l5.4-5.4-1.4-1.4-4 4-2-2-1.4 1.4 3.4 3.4z"/></svg>',
  muted: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H2v6h4l5 4V5zM22 9l-6 6M16 9l6 6"/></svg>',
  banned: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M4.93 4.93l14.14 14.14"/></svg>',
};

const BADGE_TIP = { owner: 'Owner', admin: 'Admin', verified: 'Verified', muted: 'Muted', banned: 'Banned' };

function badgesFor(u) {
  if (!u) return '';
  let h = '';
  if (u.role === 'owner') h += `<span class="badge owner" data-tip="${BADGE_TIP.owner}">${BADGE_SVG.owner}</span>`;
  else if (u.role === 'admin') h += `<span class="badge admin" data-tip="${BADGE_TIP.admin}">${BADGE_SVG.admin}</span>`;
  if (u.verified) h += `<span class="badge verified" data-tip="${BADGE_TIP.verified}">${BADGE_SVG.verified}</span>`;
  if (u.muted) h += `<span class="badge muted" data-tip="${BADGE_TIP.muted}">${BADGE_SVG.muted}</span>`;
  if (u.banned) h += `<span class="badge banned" data-tip="${BADGE_TIP.banned}">${BADGE_SVG.banned}</span>`;
  return h;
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

function showView(name) {
  const map = { chat: 'chatView', profile: 'profileView', edit: 'editView' };
  Object.entries(map).forEach(([k, id]) => {
    const v = document.getElementById(id);
    if (v) v.classList.toggle('hidden', k !== name);
  });
  if (name === 'chat') {
    requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
  }
  closeSidebar();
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
      <div class="user-points" style="font-size: 11px; color: var(--gold); font-family: var(--mono); margin-top: 2px;">🪙 ${Number(me.points || 0).toLocaleString()}</div>
    </div>
  `;
  attachBadgeClick(box);
  box.onclick = () => openProfile(me.id);
}

function updateChatLock() {
  if (!chatOpen && !me.isAdmin) chatClosedBanner?.classList.remove('hidden');
  else chatClosedBanner?.classList.add('hidden');

  if (me.muted) mutedBanner?.classList.remove('hidden');
  else mutedBanner?.classList.add('hidden');

  if ((!chatOpen && !me.isAdmin) || me.muted) {
    input.disabled = true;
    sendBtn.disabled = true;
    input.placeholder = me.muted ? 'You are muted' : 'Chat is closed';
  } else {
    input.disabled = false;
    sendBtn.disabled = false;
    input.placeholder = 'Write a message...';
  }
}

function buildReplyPreviewHTML(replyId) {
  const parent = messageMap.get(replyId);
  if (!parent) return '';
  const name = parent.display_name || parent.username || 'User';
  let text;
  if (parent.is_deleted) {
    text = parent.deleted_by === 'admin' ? 'Removed by admin' : 'Deleted';
  } else {
    text = (parent.content || '').slice(0, 80);
  }
  return `
    <div class="msg-reply-preview" data-jump="${escapeAttr(parent.id)}">
      <span class="rp-name">${escapeHTML(name)}</span>
      <span class="rp-text">${escapeHTML(text)}</span>
    </div>
  `;
}

function setReply(m) {
  if (!m || m.is_deleted) return;
  if (me.muted) { toast('You are muted', 'bad'); return; }
  if (!chatOpen && !me.isAdmin) { toast('Chat is closed', 'bad'); return; }
  replyTarget = m;
  const name = m.display_name || m.username || 'User';
  replyName.textContent = name;
  replyText.textContent = (m.content || '').slice(0, 80);
  replyBar.classList.remove('hidden');
  input.focus();
}

function clearReply() {
  replyTarget = null;
  replyBar.classList.add('hidden');
}

cancelReply?.addEventListener('click', clearReply);

function scrollToMsg(id) {
  const el = messagesEl.querySelector(`.msg[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1200);
}

function attachSwipe(bodyEl, m) {
  if (!bodyEl) return;
  let startX = 0, startY = 0, curX = 0;
  let active = false, decided = false, horizontal = false;
  const TH = 60;
  const dir = (me && m.user_id === me.id) ? -1 : 1;

  bodyEl.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || m.is_deleted) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    curX = 0;
    active = true;
    decided = false;
    horizontal = false;
    bodyEl.style.transition = 'none';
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
    if (delta < 0) { bodyEl.style.transform = ''; return; }
    curX = Math.min(delta, 90);
    bodyEl.style.transform = `translateX(${dir * curX}px)`;
    bodyEl.parentElement.classList.toggle('swiping', curX > TH);
  }, { passive: true });

  bodyEl.addEventListener('touchend', () => {
    if (!active) return;
    active = false;
    bodyEl.style.transition = '';
    bodyEl.style.transform = '';
    bodyEl.parentElement.classList.remove('swiping');
    if (curX > TH) setReply(m);
    curX = 0;
  });
}

function renderMessage(m) {
  if (messageMap.has(m.id)) return;
  const isOwn = me && m.user_id === me.id;
  const isAdmin = me && (me.isAdmin === true || me.role === 'admin' || me.role === 'owner');
  const isDeleted = !!m.is_deleted;
  const deletedByAdmin = m.deleted_by === 'admin';

  const el = document.createElement('div');
  el.className = 'msg' + (isOwn ? ' own' : '') + (isDeleted ? ' deleted' : '');
  el.dataset.id = m.id;
  el.dataset.ts = m.created_at;

  const replyHTML = m.reply_to ? buildReplyPreviewHTML(m.reply_to) : '';

  let contentHTML;
  if (isDeleted) {
    if (deletedByAdmin) {
      contentHTML = isAdmin ? 'Removed by admin' : '';
    } else {
      contentHTML = 'This message was deleted';
    }
  } else {
    contentHTML = escapeHTML(m.content || '').replace(/\n/g, '<br>');
  }

  const senderName = isOwn ? 'You' : (m.display_name || m.username || 'User');
  const senderBadges = isOwn ? badgesFor(me) : badgesFor({
    role: m.role || 'user',
    verified: m.verified,
    muted: m.muted,
    banned: m.banned,
  });

  const authorHTML = `
    <div class="msg-author" data-user="${escapeAttr(m.user_id)}">
      <span>${escapeHTML(senderName)}</span>
      ${senderBadges}
    </div>
  `;

  const msgAvatar = isOwn
    ? ''
    : `<div class="msg-avatar" data-user="${escapeAttr(m.user_id)}">${
        m.picture
          ? (isVideoMedia(m.picture)
              ? `<video src="${escapeAttr(m.picture)}" autoplay loop muted playsinline></video>`
              : `<div style="width:100%;height:100%;background-image:url('${escapeAttr(m.picture)}');background-size:cover;background-position:center;border-radius:50%;"></div>`)
          : escapeHTML((m.display_name || m.username || '?').charAt(0).toUpperCase())
      }</div>`;

  el.innerHTML = `
    ${msgAvatar}
    <div class="msg-body">
      <div class="msg-swipe-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <path d="M9 17l-5-5 5-5M4 12h16"/>
        </svg>
      </div>
      <div class="msg-bubble">
        ${authorHTML}
        ${replyHTML}
        <div class="msg-content">${contentHTML}</div>
        <div class="msg-time">${formatTime(m.created_at)}</div>
      </div>
    </div>
  `;

  el.querySelector('.msg-avatar')?.addEventListener('click', () => openProfile(m.user_id));
  el.querySelector('.msg-author')?.addEventListener('click', (e) => {
    if (e.target.closest('.badge')) return;
    openProfile(m.user_id);
  });
  el.querySelector('.msg-reply-preview')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const jumpId = e.currentTarget.dataset.jump;
    scrollToMsg(jumpId);
  });

  if (!isDeleted) {
    el.querySelector('.msg-bubble')?.addEventListener('dblclick', () => setReply(m));
  }

  attachBadgeClick(el);
  attachSwipe(el.querySelector('.msg-body'), m);

  messagesEl.appendChild(el);
  messageMap.set(m.id, m);
}

function publishTypingStart() {
  if (!chatChannel || !ablyConnected) return;
  chatChannel.publish('typing-start', {
    user_id: me.id,
    display_name: me.display_name || me.username || 'User',
    picture: me.picture || null,
  }).catch(() => {});
}

function publishTypingStop() {
  if (!chatChannel || !ablyConnected) return;
  chatChannel.publish('typing-stop', { user_id: me.id }).catch(() => {});
}

function handleLocalTyping() {
  if (!chatChannel || !ablyConnected) return;
  if (me.muted) return;
  if (!chatOpen && !me.isAdmin) return;

  const hasText = input.value.trim().length > 0;

  if (!hasText) {
    stopMyTyping();
    return;
  }

  if (!myTypingActive) {
    myTypingActive = true;
    publishTypingStart();
  } else if (!myTypingThrottleTimer) {
    myTypingThrottleTimer = setTimeout(() => {
      myTypingThrottleTimer = null;
      if (myTypingActive) publishTypingStart();
    }, TYPING_THROTTLE);
  }

  clearTimeout(myTypingAfkTimer);
  myTypingAfkTimer = setTimeout(() => {
    stopMyTyping();
  }, TYPING_AFK_TIMEOUT);
}

function stopMyTyping() {
  clearTimeout(myTypingAfkTimer);
  myTypingAfkTimer = null;
  clearTimeout(myTypingThrottleTimer);
  myTypingThrottleTimer = null;
  if (myTypingActive) {
    myTypingActive = false;
    publishTypingStop();
  }
}

function addTypingUser(user) {
  if (!user || !user.user_id || user.user_id === me.id) return;

  const existing = typingUsers.get(user.user_id);
  if (existing) clearTimeout(existing.timer);

  const timer = setTimeout(() => {
    typingUsers.delete(user.user_id);
    renderTypingBar();
  }, TYPING_AFK_TIMEOUT);

  typingUsers.set(user.user_id, { user, timer });
  renderTypingBar();
}

function removeTypingUser(userId) {
  const existing = typingUsers.get(userId);
  if (existing) {
    clearTimeout(existing.timer);
    typingUsers.delete(userId);
    renderTypingBar();
  }
}

function renderTypingBar() {
  if (!typingBar || !typingContent) return;

  if (typingUsers.size === 0) {
    typingBar.classList.add('hidden');
    typingContent.innerHTML = '';
    return;
  }

  const users = Array.from(typingUsers.values()).map(x => x.user);
  const shown = users.slice(0, 3);

  const avatarsHTML = shown.map(u => {
    const pic = u.picture;
    if (pic) {
      if (isVideoMedia(pic)) {
        return `<div class="typing-avatar"><video src="${escapeAttr(pic)}" autoplay loop muted playsinline></video></div>`;
      }
      return `<div class="typing-avatar" style="background-image:url('${escapeAttr(pic)}')"></div>`;
    }
    const initial = (u.display_name || '?').trim().charAt(0).toUpperCase() || '?';
    return `<div class="typing-avatar">${escapeHTML(initial)}</div>`;
  }).join('');

  typingContent.innerHTML = `
    <div class="typing-avatars">${avatarsHTML}</div>
    <span class="typing-dots"><span></span><span></span><span></span></span>
  `;
  typingBar.classList.remove('hidden');
}

async function initAbly() {
  try {
    ablyClient = new Ably.Realtime({
      authCallback: async (tokenParams, callback) => {
        try {
          const r = await api('/api/ably-token');
          callback(null, r.tokenRequest);
        } catch (err) {
          callback(err, null);
        }
      },
      clientId: me.id,
    });

    chatChannel = ablyClient.channels.get('majlis-chat');
    await chatChannel.subscribe('new-message', (msg) => {
      try {
        const m = msg.data;
        removeTypingUser(m.user_id);
        if (!messageMap.has(m.id)) {
          const wasAtBottom = isAtBottom();
          renderMessage(m);
          if (m.created_at > lastTimestamp) lastTimestamp = m.created_at;
          if (wasAtBottom) {
            requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
          }
        }
      } catch (e) { console.error('Chat msg error:', e); }
    });

    chatChannel.subscribe('typing-start', (msg) => {
      addTypingUser(msg.data);
    });

    chatChannel.subscribe('typing-stop', (msg) => {
      removeTypingUser(msg.data.user_id);
    });

    settingsChannel = ablyClient.channels.get('majlis-settings');
    await settingsChannel.subscribe('chat-toggle', (msg) => {
      const newState = msg.data.chatOpen;
      if (chatOpen !== newState) {
        chatOpen = newState;
        updateChatLock();
        if (!newState && !me.isAdmin) toast('Chat has been closed', 'bad');
        else if (newState) toast('Chat is now open', 'ok');
      }
    });

    userChannel = ablyClient.channels.get('user-' + me.id);
    await userChannel.subscribe('account-update', async (msg) => {
      const ev = msg.data;

      if (ev.type === 'banned') {
        if (ev.value) {
          toast('You have been banned', 'bad');
          setTimeout(() => showBanned(), 800);
        } else {
          toast('You have been unbanned', 'ok');
          window.location.reload();
        }
      }

      if (ev.type === 'muted') {
        me.muted = ev.value;
        localStorage.setItem('majlis_user', JSON.stringify(me));
        updateChatLock();
        if (ev.value) toast('You have been muted', 'bad');
        else toast('You have been unmuted', 'ok');
      }

      if (ev.type === 'verified') {
        me.verified = ev.value;
        localStorage.setItem('majlis_user', JSON.stringify(me));
        renderSidebarUser();
        if (ev.value) toast('You are now verified ✅', 'ok');
        else toast('Your verification was removed', 'bad');

        lastTimestamp = 0;
        messagesEl.innerHTML = '';
        messageMap.clear();
        await pollMessages();
      }

      if (ev.type === 'role') {
        const wasAdmin = me.isAdmin;
        me.role = ev.value;
        me.isAdmin = ev.value === 'admin' || ev.value === 'owner';
        localStorage.setItem('majlis_user', JSON.stringify(me));
        renderSidebarUser();

        if (me.isAdmin && !wasAdmin) {
          adminPanelBtn?.classList.remove('hidden');
          toast('You are now an admin', 'ok');
        } else if (!me.isAdmin && wasAdmin) {
          adminPanelBtn?.classList.add('hidden');
          toast('Your admin access was removed', 'bad');
        }

        lastTimestamp = 0;
        messagesEl.innerHTML = '';
        messageMap.clear();
        await pollMessages();
      }
    });

    ablyConnected = true;

    ablyClient.connection.on('disconnected', () => {
      ablyConnected = false;
    });
    ablyClient.connection.on('connected', () => {
      ablyConnected = true;
    });

  } catch (e) {
    console.error('Ably init error:', e.message);
  }
}

async function pollMessages() {
  try {
    const url = lastTimestamp > 0 ? `/api/messages?after=${lastTimestamp}` : '/api/messages?limit=50';
    const data = await api(url);

    chatOpen = data.chat_open;
    updateChatLock();

    if (!data.messages.length) return;

    const wasAtBottom = isAtBottom();

    if (lastTimestamp === 0) {
      messagesEl.innerHTML = '';
      messageMap.clear();
      data.messages.forEach(renderMessage);
      requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
    } else {
      const needsFullRefresh = data.messages.some(m => m.reply_to && !messageMap.has(m.reply_to));
      if (needsFullRefresh) {
        lastTimestamp = 0;
        return pollMessages();
      }
      data.messages.forEach(renderMessage);
      if (wasAtBottom) {
        requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
      }
    }

    lastTimestamp = Math.max(...data.messages.map(x => x.created_at), lastTimestamp);
  } catch (e) {
    if (e.message !== 'Banned') console.error('poll error:', e.message);
  }
}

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
        <div class="name">
          <span>${escapeHTML(u.display_name || u.username)}</span>
          ${badgesFor(u)}
        </div>
      `;
      el.addEventListener('click', (e) => {
        if (e.target.closest('.badge')) return;
        openProfile(u.id);
      });
      attachBadgeClick(el);
      onlineList.appendChild(el);
    });
  } catch (e) {}
}

async function sendMessage() {
  if (me.muted) { toast('You are muted', 'bad'); return; }
  if (!chatOpen && !me.isAdmin) { toast('Chat is closed', 'bad'); return; }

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
    clearReply();
    stopMyTyping();

    if (data.message.created_at > lastTimestamp) {
      lastTimestamp = data.message.created_at;
    }
    renderMessage(data.message);
    requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });

    if (typeof data.new_points === 'number') {
      me.points = data.new_points;
      localStorage.setItem('majlis_user', JSON.stringify(me));
      renderSidebarUser();
    }

    if (chatChannel && ablyConnected) {
      chatChannel.publish('new-message', data.message).catch(() => {});
    }
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    sendBtn.disabled = false;
    updateChatLock();
  }
}

composer?.addEventListener('submit', (e) => { e.preventDefault(); sendMessage(); });
sendBtn?.addEventListener('click', (e) => { e.preventDefault(); sendMessage(); });
input?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
input?.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  handleLocalTyping();
});
input?.addEventListener('blur', () => {
  stopMyTyping();
});

let searchTimeout;
async function handleUserSearch(query) {
  const resultsEl = document.getElementById('searchResults');
  if (!resultsEl) return;
  
  if (!query.trim()) {
    resultsEl.innerHTML = '';
    resultsEl.classList.add('hidden');
    return;
  }

  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(async () => {
    try {
      const data = await api('/api/users?q=' + encodeURIComponent(query));
      resultsEl.classList.remove('hidden');
      
      if (!data.users.length) {
        resultsEl.innerHTML = '<div style="padding: 12px; text-align: center; color: var(--text-3); font-size: 12px;">لا يوجد نتائج</div>';
        return;
      }
      
      resultsEl.innerHTML = data.users.map(u => `
        <div class="search-result-item" onclick="openProfile('${u.id}'); document.getElementById('searchResults').classList.add('hidden'); document.getElementById('userSearch').value = '';">
          ${avatarHTML(u.picture, u.display_name || u.username)}
          <div class="search-result-info">
            <div class="search-result-name">${escapeHTML(u.display_name || u.username)}</div>
            <div class="search-result-username">@${escapeHTML(u.username)}</div>
          </div>
        </div>
      `).join('');
    } catch (e) { console.error(e); }
  }, 300);
}

async function openProfile(userId) {
  try {
    const data = await api('/api/users?id=' + encodeURIComponent(userId));
    const u = data.user;
    const isMe = me && u.id === me.id;

    const joined = new Date(u.created_at).toLocaleDateString('en-GB', { year: 'numeric', month: 'short' });
    const roleText = u.role === 'owner' ? 'Owner' : u.role === 'admin' ? 'Admin' : 'Member';
    const roleClass = u.role === 'owner' ? 'owner' : u.role === 'admin' ? 'admin' : 'member';
    const coverIsVideo = isVideoMedia(u.cover);
    const coverStyle = (!coverIsVideo && u.cover) ? `background-image:url('${escapeAttr(u.cover)}');` : '';
    const coverVideoHTML = coverIsVideo
      ? `<video src="${escapeAttr(u.cover)}" autoplay loop muted playsinline></video>`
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
        <div class="profile-cover" style="${coverStyle}">${coverVideoHTML}</div>
        <div class="profile-body">
          <div class="profile-head">
            ${avatarHTML(u.picture, u.display_name || u.username, 'avatar avatar-xl')}
            <div class="profile-head-info">
              <div class="profile-display-name">
                <span>${escapeHTML(u.display_name || u.username)}</span>
                ${badgesFor(u)}
              </div>
              <div class="profile-username">@${escapeHTML(u.username)}</div>
              <div class="profile-role-line">
                <span class="role-chip ${roleClass}">${roleText}</span>
              </div>
            </div>
          </div>

          <div class="profile-bio-block">
            <span class="bio-label">Bio</span>
            ${u.bio ? escapeHTML(u.bio) : ''}
          </div>

          <div class="profile-stats">
            <div class="pstat"><div class="pstat-value">0</div><div class="pstat-label">Messages</div></div>
            <div class="pstat"><div class="pstat-value">${Number(u.points || 0).toLocaleString()}</div><div class="pstat-label">Points</div></div>
            <div class="pstat"><div class="pstat-value">${days}</div><div class="pstat-label">Days</div></div>
          </div>

          <div class="profile-actions">${actionsHTML}</div>
        </div>
      </div>
    `;

    const box = document.getElementById('profileContent');
    box.innerHTML = html;
    attachBadgeClick(box);
    showView('profile');

    box.querySelector('#profileBack').addEventListener('click', () => showView('chat'));
    box.querySelector('#profileEditBtn')?.addEventListener('click', openEdit);
  } catch (e) {
    if (e.message !== 'Banned') toast(e.message, 'bad');
  }
}

function fileToDataURL(file, maxSize = 400, quality = 0.8) {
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

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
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

    const isOwner = u.role === 'owner';

    const presetURLs = [
      'https://api.dicebear.com/7.x/avataaars/svg?seed=B7R',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Ahmed',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Sara',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Layla',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Yousef',
      'https://api.dicebear.com/7.x/avataaars/svg?seed=Mohamed',
    ];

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
          <label class="field-label">Avatar ${isOwner ? '<span class="field-note">Owner: video/GIF allowed</span>' : ''}</label>
          <input type="hidden" id="editPicture" value="${escapeAttr(u.picture || '')}" />
          <label class="upload-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>
            ${isOwner ? 'Upload image / GIF / video' : 'Upload image'}
            <input type="file" id="avatarFile" accept="${isOwner ? 'image/*,video/*' : 'image/*'}" style="display:none" />
          </label>
          <div class="avatar-choices" id="avatarPresets"></div>
        </div>

        <div>
          <label class="field-label">Cover ${isOwner ? '<span class="field-note">Owner: video/GIF allowed</span>' : ''}</label>
          <input type="hidden" id="editCover" value="${escapeAttr(u.cover || '')}" />
          <label class="upload-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>
            ${isOwner ? 'Upload cover (image / GIF / video)' : 'Upload cover'}
            <input type="file" id="coverFile" accept="${isOwner ? 'image/*,video/*' : 'image/*'}" style="display:none" />
          </label>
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
    const picInput = box.querySelector('#editPicture');
    const coverInput = box.querySelector('#editCover');

    function updatePreview() {
      const name = box.querySelector('#editName').value.trim() || 'User';
      const pic = picInput.value.trim();
      pvAv.innerHTML = '';
      if (pic) {
        if (isVideoMedia(pic)) {
          pvAv.style.backgroundImage = '';
          pvAv.innerHTML = `<video src="${escapeAttr(pic)}" autoplay loop muted playsinline style="width:100%;height:100%;object-fit:cover;border-radius:50%;"></video>`;
        } else {
          pvAv.style.backgroundImage = `url('${pic.replace(/'/g, '')}')`;
          pvAv.textContent = '';
        }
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

    function renderPresets() {
      const container = box.querySelector('#avatarPresets');
      if (!container) return;
      container.innerHTML = '';
      presetURLs.forEach(url => {
        const d = document.createElement('div');
        d.className = 'avatar-choice';
        d.style.backgroundImage = `url('${url}')`;
        if (picInput.value === url) d.classList.add('active');
        d.addEventListener('click', () => {
          picInput.value = url;
          renderPresets();
          updatePreview();
        });
        container.appendChild(d);
      });
    }

    box.querySelector('#editName').addEventListener('input', () => { updatePreview(); updateCounts(); });
    box.querySelector('#editBio').addEventListener('input', updateCounts);
    box.querySelector('#editUsername').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/[^a-z0-9_]/g, '').toLowerCase().slice(0, 8);
      updateCounts();
    });

    box.querySelector('#avatarFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const isVideo = file.type.startsWith('video/');
      const isGif = file.type === 'image/gif';

      if ((isVideo || isGif) && !isOwner) {
        toast('Only owner can upload animated media', 'bad');
        return;
      }
      if (isVideo && file.size > 2000000) {
        toast('Video too large (max 2MB)', 'bad');
        return;
      }
      if (isGif && file.size > 2000000) {
        toast('GIF too large (max 2MB)', 'bad');
        return;
      }

      try {
        toast('Processing...', '');
        if (isVideo || isGif) {
          const base64 = await fileToBase64(file);
          picInput.value = base64;
          updatePreview();
        } else {
          const dataURL = await fileToDataURL(file, 300, 0.8);
          picInput.value = dataURL;
          updatePreview();
          renderPresets();
        }
        toast('Ready — press Save', 'ok');
      } catch (err) { toast('Failed to load file', 'bad'); }
    });

    box.querySelector('#coverFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const isVideo = file.type.startsWith('video/');
      const isGif = file.type === 'image/gif';

      if ((isVideo || isGif) && !isOwner) {
        toast('Only owner can upload animated media', 'bad');
        return;
      }
      if (isVideo && file.size > 4000000) {
        toast('Video too large (max 4MB)', 'bad');
        return;
      }
      if (isGif && file.size > 4000000) {
        toast('GIF too large (max 4MB)', 'bad');
        return;
      }

      try {
        toast('Processing...', '');
        if (isVideo || isGif) {
          const base64 = await fileToBase64(file);
          coverInput.value = base64;
        } else {
          const dataURL = await fileToDataURL(file, 800, 0.75);
          coverInput.value = dataURL;
        }
        toast('Ready — press Save', 'ok');
      } catch (err) { toast('Failed to load file', 'bad'); }
    });

    box.querySelector('#backFromEdit').addEventListener('click', () => showView('chat'));
    box.querySelector('#cancelEdit').addEventListener('click', () => showView('chat'));

    box.querySelector('#saveEdit').addEventListener('click', async () => {
      const btn = box.querySelector('#saveEdit');
      btn.disabled = true;
      const body = {
        username: box.querySelector('#editUsername').value.trim(),
        display_name: box.querySelector('#editName').value.trim(),
        picture: picInput.value.trim(),
        cover: coverInput.value.trim(),
        bio: box.querySelector('#editBio').value.trim(),
      };
      try {
        await api('/api/users/me', { method: 'POST', body: JSON.stringify(body) });
        toast('Saved', 'ok');
        const fresh = await api('/api/users/me');
        me = fresh.user;
        localStorage.setItem('majlis_user', JSON.stringify(me));
        renderSidebarUser();
        updateChatLock();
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
    renderPresets();
  } catch (e) {
    if (e.message !== 'Banned') toast(e.message, 'bad');
  }
}

document.getElementById('myProfileBtn')?.addEventListener('click', () => openProfile(me.id));

document.getElementById('logoutBtn')?.addEventListener('click', () => {
  localStorage.removeItem('majlis_token');
  localStorage.removeItem('majlis_user');
  window.location.replace('/');
});

document.getElementById('requestUnbanBtn')?.addEventListener('click', () => {
  toast('Your request has been sent to admin', 'ok');
});

async function syncState() {
  try {
    const data = await api('/api/users/me');
    const fresh = data.user;

    if (fresh.banned) { showBanned(); return; }

    if (fresh.muted !== me.muted) {
      me.muted = fresh.muted;
      updateChatLock();
    }

    if (fresh.role !== me.role || fresh.verified !== me.verified) {
      const wasAdmin = me.isAdmin;
      me.role = fresh.role;
      me.verified = fresh.verified;
      me.isAdmin = fresh.role === 'admin' || fresh.role === 'owner';
      renderSidebarUser();

      if (me.isAdmin && !wasAdmin) adminPanelBtn?.classList.remove('hidden');
      else if (!me.isAdmin && wasAdmin) adminPanelBtn?.classList.add('hidden');
    }

    if (fresh.display_name !== me.display_name || fresh.picture !== me.picture) {
      me.display_name = fresh.display_name;
      me.picture = fresh.picture;
      renderSidebarUser();
    }

    const pointsChanged = fresh.points !== me.points;
    me = { ...me, ...fresh };
    if (pointsChanged) renderSidebarUser();
    localStorage.setItem('majlis_user', JSON.stringify(me));
  } catch (e) {}
}

async function init() {
  if (me.banned) { showBanned(); return; }

  if (adminPanelBtn && (me.isAdmin === true || me.role === 'admin' || me.role === 'owner')) {
    adminPanelBtn.classList.remove('hidden');
    adminPanelBtn.addEventListener('click', () => { window.location.href = '/mjpanel-x9k3q7'; });
  }

  const searchInput = document.getElementById('userSearch');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => handleUserSearch(e.target.value));
  }
  const supportBtn = document.getElementById('supportBotBtn');
  if (supportBtn) {
    supportBtn.addEventListener('click', () => {
      window.location.href = '/support-bot';
    });
  }

  renderSidebarUser();
  updateChatLock();
  await pollMessages();
  await pollOnline();

  await initAbly();

  setInterval(pollMessages, 15000);
  setInterval(pollOnline, 10000);
  setInterval(syncState, 30000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    pollMessages();
    pollOnline();
    syncState();
  }
});

init();
