const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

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
} catch (e) {
  me = null;
}

if (!me) {
  localStorage.clear();
  window.location.replace('/');
  throw new Error('No user');
}

const STORE_ITEMS = [
  { id: 'nc-cyan', type: 'name', name: 'نيون سماوي', price: 1000, cls: 'fx-cyan' },
  { id: 'nc-gold', type: 'name', name: 'توهج ذهبي', price: 1500, cls: 'fx-gold' },
  { id: 'nc-fire', type: 'name', name: 'توهج ناري', price: 1200, cls: 'fx-fire' },
  { id: 'nc-purple', type: 'name', name: 'توهج بنفسجي', price: 1800, cls: 'fx-purple' },
  { id: 'nc-aurora', type: 'name', name: 'شفق قطبي', price: 2500, cls: 'fx-aurora' },
  { id: 'fr-cyan', type: 'frame', name: 'برواز نيون', price: 800, cls: 'frame-cyan' },
  { id: 'fr-gold', type: 'frame', name: 'برواز ذهبي', price: 1000, cls: 'frame-gold' }
];

const state = {
  me: me,
  ownedItems: [],
  activeScreen: 'chats',
  activeChat: null,
  messages: new Map(),
  lastTimestamp: 0,
  replyTarget: null,
  chatOpen: true,
  ablyClient: null,
  chatChannel: null,
  settingsChannel: null,
  userChannel: null,
  ablyConnected: false,
  typingUsers: new Map(),
  myTypingActive: false,
  myTypingTimer: null,
  botFlow: null,
  pollInterval: null,
  searchTimeout: null,
  starInterval: null,
  viewedUserId: null,
  isSending: false,
  lastSentAt: 0,
  rooms: { channels: [], groups: [], pending: [] },
  roomHasMore: false,
  roomOldest: 0,
  dmHasMore: false,
  dmOldest: 0,
  dms: [],
  unread: { bot: 0, public: 0, dm: 0, rooms: {} },
  activeRoom: null
};

function parseOwnedItems(raw) {
  try {
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

state.ownedItems = parseOwnedItems(state.me.owned_items);

function saveMe() {
  try {
    localStorage.setItem('majlis_user', JSON.stringify(state.me));
  } catch (e) {}
}

function getItemById(itemId) {
  if (!itemId) return null;
  return STORE_ITEMS.find(i => i.id === itemId) || null;
}

function getUserAvatar(user) {
  if (!user) return 'https://api.dicebear.com/7.x/avataaars/svg?seed=user';
  if (user.picture) return user.picture;
  return 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + (user.username || 'user');
}

function getBotAvatar() {
  return 'https://api.dicebear.com/7.x/bottts/svg?seed=support';
}

function escapeHTML(s) {
  if (!s) return '';
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

// The verification mark: one shape everywhere a name is shown.
function vCheck(verified, size) {
  if (!verified) return '';
  const cls = 'v-check' + (size === 'lg' ? ' lg' : '');
  return '<span class="' + cls + '" title="موثّق" aria-label="موثّق">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="11" fill="currentColor"/>' +
      '<circle cx="12" cy="12" r="9.6" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="1.3"/>' +
      '<path d="M7.3 12.4l3.1 3.1 6.4-6.6" fill="none" stroke="#fff" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg></span>';
}

function blockedHTML(opts) {
  return `
    <div class="blocked-view">
      <div class="blocked-badge">
        <svg viewBox="0 0 24 24"><rect x="4.5" y="10.6" width="15" height="9.9" rx="2.6"/><path d="M8 10.6V7.2a4 4 0 0 1 8 0v3.4"/><path d="M12 14.4v2.4"/></svg>
      </div>
      <div class="blocked-kicker">BLOCKED</div>
      <div class="blocked-title">${escapeHTML(opts.title || '')}</div>
      <div class="blocked-text">${escapeHTML(opts.text || '')}</div>
      ${opts.note ? `<div class="blocked-note">${escapeHTML(opts.note)}</div>` : ''}
    </div>`;
}

function showAccountBlocked() {
  let el = document.getElementById('accountBlocked');
  if (!el) {
    el = document.createElement('div');
    el.id = 'accountBlocked';
    el.className = 'blocked-page';
    document.body.appendChild(el);
  }
  el.innerHTML = blockedHTML({
    title: 'حسابك محظور',
    text: 'الإدارة أوقفت حسابك، فمش هتقدر تدخل ولا تبعت رسايل.',
    note: 'لو ده حصل بالغلط، كلّم الدعم من نفس الإيميل اللي سجلت بيه.'
  }) + '<button class="btn-ghost blocked-btn" id="blockedLogout">تسجيل الخروج</button>';
  const btn = el.querySelector('#blockedLogout');
  if (btn) btn.addEventListener('click', () => { localStorage.clear(); window.location.replace('/'); });
  el.classList.remove('hidden');
  const nav = document.getElementById('bottomNav');
  if (nav) nav.style.display = 'none';
}

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function relTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return formatTime(ts);
  const yest = new Date(now.getTime() - 86400000);
  if (d.toDateString() === yest.toDateString()) return 'أمس';
  if (now - d < 7 * 86400000) return d.toLocaleDateString('ar-EG', { weekday: 'short' });
  return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'numeric' });
}

function formatDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function daysSince(ts) {
  if (!ts) return 1;
  return Math.max(1, Math.floor((Date.now() - ts) / 86400000));
}

function getRoleLabel(role) {
  if (role === 'owner') return 'Owner';
  if (role === 'admin') return 'Admin';
  return 'Member';
}

function generateLocalId(prefix) {
  return (prefix || 'id') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

const api = (path, opts = {}) => {
  return fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token,
      ...(opts.headers || {})
    }
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) {
      localStorage.clear();
      window.location.replace('/');
      throw new Error('Session expired');
    }
    if (r.status === 403 && (data.error === 'You are banned' || data.error === 'Account banned')) {
      showAccountBlocked();
      throw new Error('Banned');
    }
    if (!r.ok || !data.ok) {
      throw new Error(data.error || 'API Error');
    }
    return data;
  });
};

const toastEl = $('#toast');
let toastTimer = null;
function toast(msg, type = 'ok') {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
  }, 2800);
}

function updatePointsUI() {
  const formatted = Number(state.me.points || 0).toLocaleString('en-US');
  const storeBal = $('#storeBalance');
  if (storeBal) storeBal.textContent = formatted;
  const myPts = $('#myPoints');
  if (myPts) myPts.textContent = formatted;
}

function startStars() {
  stopStars();
  let toggle = true;
  const s1 = $('.star-1');
  const s2 = $('.star-2');
  if (!s1 || !s2) return;
  s1.classList.add('show');
  state.starInterval = setInterval(() => {
    if (state.activeScreen !== 'profile') return;
    const star1 = $('.star-1');
    const star2 = $('.star-2');
    if (star1 && star2) {
      star1.classList.toggle('show', toggle);
      star2.classList.toggle('show', !toggle);
      toggle = !toggle;
    }
  }, 2000);
}

function stopStars() {
  if (state.starInterval) {
    clearInterval(state.starInterval);
    state.starInterval = null;
  }
}

function switchTab(tab) {
  if (state.pollInterval) {
    clearInterval(state.pollInterval);
    state.pollInterval = null;
  }
  stopStars();
  state.activeScreen = tab;
  $$('.screen').forEach(s => s.classList.remove('active'));
  const target = $('#screen-' + tab);
  if (target) target.classList.add('active');
  $$('.tab-btn').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === tab);
  });
  const nav = $('#bottomNav');
  if (nav) nav.style.display = 'flex';
  if (tab === 'chats') {
    renderChatsScreen();
  } else if (tab === 'profile') {
    renderProfileScreen();
  } else if (tab === 'store') {
    renderStoreScreen();
  } else if (tab === 'channels') {
    renderChannelsScreen();
  }
}

function switchTabDirect(tab) {
  if (state.pollInterval) {
    clearInterval(state.pollInterval);
    state.pollInterval = null;
  }
  stopStars();
  state.activeScreen = tab;
  $$('.screen').forEach(s => s.classList.remove('active'));
  const target = $('#screen-' + tab);
  if (target) target.classList.add('active');
  const nav = $('#bottomNav');
  if (nav) nav.style.display = 'flex';
  $$('.tab-btn').forEach(t => t.classList.remove('active'));
}

function openChat(type) {
  state.activeRoom = null;
  if (state.pollInterval) {
    clearInterval(state.pollInterval);
    state.pollInterval = null;
  }
  state.activeScreen = 'chat';
  state.activeChat = type;
  state.messages = new Map();
  state.lastTimestamp = 0;
  state.replyTarget = null;
  state.botFlow = null;
  state.typingUsers = new Map();
  
  $$('.screen').forEach(s => s.classList.remove('active'));
  const chatScreen = $('#screen-chat');
  if (chatScreen) chatScreen.classList.add('active');
  
  const nav = $('#bottomNav');
  if (nav) nav.style.display = 'none';
  
  const isBot = type === 'bot';
  const headerHTML = `
    <button class="icon-btn" onclick="switchTab('chats')">
      <svg viewBox="0 0 24 24"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
    </button>
    ${isBot
      ? '<div class="item-avatar bot" style="width:38px;height:38px;font-size:20px;">🤖</div>'
      : '<div class="item-avatar group" style="width:38px;height:38px;font-size:18px;">#</div>'}
    <div class="header-text">
      <div class="header-name">${isBot ? 'Support Bot' : 'الشات العام'}</div>
      <div class="header-sub">
        <span class="dot-online"></span>
        ${isBot ? 'متاح دائماً' : 'متصل الآن'}
      </div>
    </div>
    ${isBot ? '' : `<button class="icon-btn" id="publicMembersBtn" title="الأعضاء">
      <svg viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/></svg>
    </button>`}
  `;
  const topBar = $('#chatTopBar');
  if (topBar) topBar.innerHTML = headerHTML;
  const pubMembers = $('#publicMembersBtn');
  if (pubMembers) pubMembers.addEventListener('click', () => openMembers('general', 'الشات العام'));
  
  const messagesEl = $('#messages');
  if (messagesEl) messagesEl.innerHTML = '';
  
  const inputEl = $('#messageInput');
  if (inputEl) {
    inputEl.value = '';
    inputEl.style.height = 'auto';
    inputEl.disabled = false;
    inputEl.placeholder = 'اكتب رسالة...';
  }
  
  const sendBtn = $('#sendBtn');
  if (sendBtn) sendBtn.disabled = false;
  
  const replyBar = $('#replyBar');
  if (replyBar) replyBar.classList.add('hidden');
  
  const closedBanner = $('#chatClosedBanner');
  if (closedBanner) closedBanner.classList.add('hidden');
  
  const typingBar = $('#typingBar');
  if (typingBar) typingBar.classList.add('hidden');
  
  if (isBot) {
    initBotChat();
    markRead('bot');
  } else {
    loadMessages();
    state.pollInterval = setInterval(() => {
      loadMessages();
    }, 15000);
  }
}

async function loadDms() {
  try {
    const d = await api('/api/dms');
    state.dms = d.threads || [];
  } catch (e) { state.dms = []; }
  if (state.activeScreen === 'chats') renderChatsScreen();
}

async function openDm(peer) {
  if (state.pollInterval) { clearInterval(state.pollInterval); state.pollInterval = null; }
  state.activeScreen = 'chat';
  state.activeChat = 'dm';
  state.activeRoom = { id: 'dm-' + peer.id, name: peer.display_name || peer.username, dm: true, peer: peer };
  state.messages = new Map();
  state.replyTarget = null;
  state.dmHasMore = false;
  state.dmOldest = 0;

  $$('.screen').forEach(x => x.classList.remove('active'));
  const chatScreen = $('#screen-chat');
  if (chatScreen) chatScreen.classList.add('active');
  const nav = $('#bottomNav');
  if (nav) nav.style.display = 'none';

  const frameCls = peer.avatar_frame ? (getItemById(peer.avatar_frame) || {}).cls || '' : '';
  const colorCls = peer.name_color ? (getItemById(peer.name_color) || {}).cls || '' : '';
  const topBar = $('#chatTopBar');
  if (topBar) {
    topBar.innerHTML = `
      <button class="icon-btn" onclick="switchTab('chats')">
        <svg viewBox="0 0 24 24"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
      </button>
      <div class="msg-avatar ${frameCls}" style="width:32px;height:32px;margin:0;"><img src="${escapeHTML(getUserAvatar(peer))}" alt=""></div>
      <div class="header-text">
        <div class="header-name ${colorCls}">${escapeHTML(peer.display_name || peer.username)}${vCheck(peer.verified)}</div>
        <div class="header-sub"><span class="dot-online"></span>محادثة خاصة</div>
      </div>`;
  }
  const closedBanner = $('#chatClosedBanner');
  if (closedBanner) closedBanner.classList.add('hidden');
  const replyBar = $('#replyBar');
  if (replyBar) replyBar.classList.add('hidden');

  const messagesEl = $('#messages');
  if (messagesEl) messagesEl.innerHTML = '';
  await loadDmMessages(peer.id);
  state.dms.forEach(t => { if (t.peer && t.peer.id === peer.id) t.unread = 0; });
  if (state.unread.dm) state.unread.dm = 0;
  paintUnread();
  loadDms();
  loadUnread();
}

async function loadDmMessages(peerId, opts) {
  const o = opts || {};
  const before = Number(o.before || 0);
  try {
    const d = await api('/api/dms?with=' + encodeURIComponent(peerId) + (before ? '&before=' + before : ''));
    const container = $('#messages');
    const list = d.messages || [];
    if (before) {
      const prevH = container ? container.scrollHeight : 0;
      const prevTop = container ? container.scrollTop : 0;
      list.forEach(m => renderMessage(m, false, { prepend: true }));
      if (container) container.scrollTop = container.scrollHeight - prevH + prevTop;
    } else {
      if (container) container.innerHTML = '';
      state.messages = new Map();
      list.forEach(m => renderMessage(m, false, { quiet: true }));
      if (container) container.scrollTop = container.scrollHeight;
    }
    state.dmHasMore = !!d.has_more;
    if (list.length) state.dmOldest = list[0].created_at;
    paintLoadOlder('dm');
  } catch (e) { toast(e.message, 'bad'); }
}

async function loadRooms() {
  try {
    const d = await api('/api/rooms');
    state.rooms = { channels: d.channels || [], groups: d.groups || [], pending: d.pending || [] };
  } catch (e) {
    state.rooms = { channels: [], groups: [], pending: [] };
  }
  if (state.activeScreen === 'chats') renderChatsScreen();
  if (state.activeScreen === 'channels') renderChannelsScreen();
}

function isAdminUser() {
  const me = state.me || {};
  return me.isAdmin === true || me.role === 'admin' || me.role === 'owner';
}

function roomAvatar(r, size) {
  const style = size ? ` style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.44)}px;"` : '';
  if (r && r.picture) return `<div class="item-avatar group room-pic"${style}><img src="${escapeHTML(r.picture)}" alt="" onerror="this.style.display='none';this.parentElement.textContent='#'"></div>`;
  return `<div class="item-avatar group"${style}>#</div>`;
}

function roomRow(r) {
  const kind = r.kind === 'group' ? 'مجموعة' : 'قناة';
  const tags = (r.status === 'pending' ? ' <span class="channel-tag">قيد المراجعة</span>' : '')
    + (r.banned ? ' <span class="channel-tag blocked-tag">محظورة</span>' : '');
  const count = Number(r.members_count || 0);
  const lastAt = Number(r.last_at || 0);
  const lastText = String(r.last_text || '').trim();
  const lastAuthor = String(r.last_name || '').trim();
  const previewHTML = r.banned ? escapeHTML('الإدارة أوقفتها')
    : (r.status === 'pending' ? escapeHTML('مستنية موافقة الإدارة')
      : (lastText
        ? (lastAuthor ? `<span class="pv-author">${escapeHTML(lastAuthor)}${vCheck(r.last_verified)}</span>` : '') + escapeHTML(lastText)
        : escapeHTML('مفيش رسايل لسه')));
  const timeLabel = lastAt ? relTime(lastAt) : kind;
  const countChip = count ? `<span class="room-count">${count} ${r.kind === 'group' ? 'عضو' : 'متابع'}</span>` : '';
  return `
    <div class="item room-item${r.banned ? ' is-banned' : ''}" data-room="${escapeHTML(r.id)}" data-name="${escapeHTML(r.name)}">
      ${roomAvatar(r)}
      <div class="item-content">
        <div class="item-row-1">
          <span class="item-name">${escapeHTML(r.name)}${tags}</span>
          <span class="item-time">${timeLabel}</span>
        </div>
        <div class="item-row-2">
          <span class="item-preview">${previewHTML}</span>
          ${countChip}
          ${badgeHTML('room:' + r.id, (state.unread.rooms || {})[r.id] || 0)}
        </div>
      </div>
    </div>`;
}

function renderChannelsScreen() {
  const el = $('#channelsList');
  if (!el) return;
  const section = (title, items, kind) => {
    const empty = kind === 'group'
      ? 'مفيش مجموعات لسه. اعمل واحدة بالزائد.'
      : 'مفيش قنوات لسه. اعمل واحدة بالزائد — بتظهر بعد موافقة الإدارة.';
    return `
    <div class="sect-row">
      <span class="sect">${title}</span>
      <button class="sect-add" data-new="${kind}">+</button>
    </div>
    ${items.length ? items.map(roomRow).join('') : `<div class="chan-empty">${empty}</div>`}
  `;
  };
  el.innerHTML = section('القنوات', state.rooms.channels, 'channel') + section('المجموعات', state.rooms.groups, 'group');
  el.querySelectorAll('[data-room]').forEach(row => {
    row.addEventListener('click', () => {
      const all = state.rooms.channels.concat(state.rooms.groups);
      const room = all.filter(r => r.id === row.dataset.room)[0];
      if (room) openRoom(room);
    });
  });
  el.querySelectorAll('[data-new]').forEach(b => {
    b.addEventListener('click', (e) => { e.stopPropagation(); openCreateRoom(b.dataset.new); });
  });
}

async function openRoom(roomOrId, nameArg) {
  const room = (typeof roomOrId === 'object' && roomOrId) ? roomOrId : { id: roomOrId, name: nameArg };
  const roomId = room.id;
  const name = room.name;
  if (state.pollInterval) { clearInterval(state.pollInterval); state.pollInterval = null; }
  state.activeScreen = 'chat';
  state.activeChat = 'room';
  state.activeRoom = { id: roomId, name: name || '', room: room };
  state.messages = new Map();
  state.lastTimestamp = 0;
  state.replyTarget = null;
  state.roomHasMore = false;
  state.roomOldest = 0;

  $$('.screen').forEach(x => x.classList.remove('active'));
  const chatScreen = $('#screen-chat');
  if (chatScreen) chatScreen.classList.add('active');
  const nav = $('#bottomNav');
  if (nav) nav.style.display = 'none';

  const topBar = $('#chatTopBar');
  if (topBar) {
    topBar.innerHTML = `
      <button class="icon-btn" onclick="switchTab('chats')">
        <svg viewBox="0 0 24 24"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
      </button>
      ${roomAvatar(room, 38)}
      <div class="header-text">
        <div class="header-name">${escapeHTML(name || '')}</div>
        <div class="header-sub"><span class="dot-online"></span>${room.kind === 'group' ? 'مجموعة' : 'قناة'}</div>
      </div>
      <button class="icon-btn" id="roomSearchBtn" title="بحث">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      </button>
      <button class="icon-btn" id="roomMembersBtn" title="الأعضاء">
        <svg viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/></svg>
      </button>
      <button class="icon-btn" id="roomMenuBtn" title="إدارة">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg>
      </button>`;
  }
  const searchBtn = $('#roomSearchBtn');
  if (searchBtn) searchBtn.addEventListener('click', () => openRoomSearch(roomId, name));
  const membersBtn = $('#roomMembersBtn');
  if (membersBtn) membersBtn.addEventListener('click', () => openMembers(roomId, name));
  const menuBtn = $('#roomMenuBtn');
  if (menuBtn) menuBtn.addEventListener('click', () => openRoomMenu(room));

  const messagesEl = $('#messages');
  if (messagesEl) messagesEl.innerHTML = '';
  const replyBar = $('#replyBar');
  if (replyBar) replyBar.classList.add('hidden');
  const closedBanner = $('#chatClosedBanner');
  if (closedBanner) closedBanner.classList.add('hidden');
  if (chatScreen) chatScreen.classList.remove('room-blocked');

  await loadRoomMessages();
}

function paintLoadOlder(scope) {
  const container = $('#messages');
  if (!container) return;
  const existing = document.getElementById('loadOlderBtn');
  const hasMore = scope === 'dm' ? state.dmHasMore : state.roomHasMore;
  if (!hasMore) {
    if (existing) existing.remove();
    return;
  }
  if (existing) return;
  const btn = document.createElement('button');
  btn.id = 'loadOlderBtn';
  btn.className = 'load-older';
  btn.type = 'button';
  btn.textContent = 'حمّل الأقدم';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'بيحمّل…';
    if (scope === 'dm' && state.activeRoom && state.activeRoom.peer) await loadDmMessages(state.activeRoom.peer.id, { before: state.dmOldest });
    else await loadRoomMessages({ before: state.roomOldest });
    const b = document.getElementById('loadOlderBtn');
    if (b) { b.disabled = false; b.textContent = 'حمّل الأقدم'; }
  });
  container.insertBefore(btn, container.firstChild);
}

async function loadRoomMessages(opts) {
  if (!state.activeRoom) return;
  const o = opts || {};
  const before = Number(o.before || 0);
  try {
    const d = await api('/api/rooms/messages?room=' + encodeURIComponent(state.activeRoom.id) + (before ? '&before=' + before : ''));
    const container = $('#messages');
    if (d.banned) {
      const info = d.room || {};
      const kind = info.kind === 'group' ? 'المجموعة' : 'القناة';
      const nm = info.name || state.activeRoom.name || '';
      if (container) container.innerHTML = blockedHTML({
        title: kind + ' محظورة',
        text: 'الإدارة أوقفت «' + nm + '». مش هتقدر تقرا الرسايل أو تكتب هنا لحد ما الحظر يتفك.',
        note: 'لو ده حصل بالغلط، كلّم الدعم من شات البوت.'
      });
      const screen = $('#screen-chat');
      if (screen) screen.classList.add('room-blocked');
      const sub = document.querySelector('#chatTopBar .header-sub');
      if (sub) sub.innerHTML = '<span class="dot-blocked"></span>محظورة';
      return;
    }
    const screenEl = $('#screen-chat');
    if (screenEl) screenEl.classList.remove('room-blocked');
    const list = d.messages || [];
    if (before) {
      const prevH = container ? container.scrollHeight : 0;
      const prevTop = container ? container.scrollTop : 0;
      list.forEach(m => renderMessage(m, false, { prepend: true }));
      if (container) container.scrollTop = container.scrollHeight - prevH + prevTop;
    } else {
      if (container) container.innerHTML = '';
      state.messages = new Map();
      list.forEach(m => renderMessage(m, false, { quiet: true }));
      if (container) container.scrollTop = container.scrollHeight;
    }
    state.roomHasMore = !!d.has_more;
    if (list.length) state.roomOldest = list[0].created_at;
    paintLoadOlder('room');
    const last = list[list.length - 1];
    if (!before) markRead('room', state.activeRoom.id, last ? last.created_at : Date.now());
  } catch (e) {
    toast(e.message, 'bad');
  }
}

async function jumpToMessage(id) {
  if (document.querySelector('.msg[data-id="' + id + '"]')) { scrollToMsg(id); return; }
  let guard = 0;
  while (state.roomHasMore && guard < 8) {
    await loadRoomMessages({ before: state.roomOldest });
    guard++;
    if (document.querySelector('.msg[data-id="' + id + '"]')) { scrollToMsg(id); return; }
  }
  toast('الرسالة دي أقدم من اللي اتحمّل', 'bad');
}

function openRoomSearch(roomId, name) {
  const old = document.getElementById('roomSearch');
  if (old) { old.remove(); return; }
  const panel = document.createElement('div');
  panel.className = 'room-search';
  panel.id = 'roomSearch';
  panel.innerHTML = `
    <div class="rs-head">
      <span class="rs-title">بحث</span>
      <button class="icon-btn" id="roomSearchClose" title="إغلاق">×</button>
    </div>
    <div class="rs-input-wrap">
      <input class="field" id="roomSearchInput" placeholder="ابحث في ${escapeHTML(name || 'الرسايل')}…" autocomplete="off">
    </div>
    <div class="rs-body" id="roomSearchBody"><div class="empty-state">اكتب كلمة وابدأ البحث</div></div>`;
  document.getElementById('screen-chat').appendChild(panel);
  const input = panel.querySelector('#roomSearchInput');
  if (input) input.focus();
  panel.querySelector('#roomSearchClose').addEventListener('click', () => panel.remove());

  let timer = null;
  const run = async () => {
    const q = input.value.trim();
    const body = panel.querySelector('#roomSearchBody');
    if (!q) { body.innerHTML = '<div class="empty-state">اكتب كلمة وابدأ البحث</div>'; return; }
    body.innerHTML = '<div class="empty-state">بيدور…</div>';
    try {
      const d = await api('/api/rooms/messages?room=' + encodeURIComponent(roomId) + '&q=' + encodeURIComponent(q));
      const results = d.results || [];
      if (!results.length) { body.innerHTML = '<div class="empty-state">مفيش نتايج</div>'; return; }
      body.innerHTML = results.map(r => `
        <button class="rs-hit" type="button" data-hit="${escapeHTML(r.id)}">
          <div class="rs-hit-top">
            <span class="rs-hit-name">${escapeHTML(r.display_name || '')}${vCheck(r.verified)}</span>
            <span class="rs-hit-time">${relTime(r.created_at)} · ${formatTime(r.created_at)}</span>
          </div>
          <div class="rs-hit-text">${escapeHTML(r.content || '')}</div>
        </button>`).join('');
      body.querySelectorAll('[data-hit]').forEach(btn => {
        btn.addEventListener('click', async () => {
          panel.remove();
          await jumpToMessage(btn.dataset.hit);
        });
      });
    } catch (e) {
      body.innerHTML = '<div class="empty-state">' + escapeHTML(e.message) + '</div>';
    }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 320); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); run(); } });
}

function openRoomMenu(room) {
  const old = document.getElementById('roomMenu');
  if (old) { old.remove(); return; }
  const mine = room.owner_id && room.owner_id === state.me.id;
  const isDefault = !room.owner_id;
  const sheet = document.createElement('div');
  sheet.className = 'create-sheet';
  sheet.id = 'roomMenu';
  sheet.innerHTML = `
    <div class="cs-card">
      <div class="cs-title">${escapeHTML(room.name || '')}</div>
      <div class="cs-sub">${room.kind === 'group' ? 'مجموعة' : 'قناة'}${mine ? ' • تملكها' : ''}</div>
      ${mine ? `<button class="menu-btn" id="rmEdit">تعديل الاسم والصورة</button>
      <button class="menu-btn" id="rmMembers">${room.kind === 'group' ? 'الأعضاء' : 'المتابعين'}</button>` : ''}
      ${mine ? `<button class="menu-btn danger" id="rmDelete">حذف ${room.kind === 'group' ? 'المجموعة' : 'القناة'}</button>` : ''}
      ${(!mine && !isDefault) ? `<button class="menu-btn danger" id="rmLeave">${room.kind === 'group' ? 'مغادرة المجموعة' : 'إلغاء المتابعة'}</button>` : ''}
      ${isDefault ? '<div class="cs-note">القنوات الأساسية بتفضل مع كل الحسابات.</div>' : ''}
      <div class="cs-actions"><button class="btn-ghost" id="rmClose">إغلاق</button></div>
    </div>`;
  document.body.appendChild(sheet);
  sheet.querySelector('#rmClose').addEventListener('click', () => sheet.remove());
  const edit = sheet.querySelector('#rmEdit');
  if (edit) edit.addEventListener('click', () => { sheet.remove(); openRoomSettings(room); });
  const mem = sheet.querySelector('#rmMembers');
  if (mem) mem.addEventListener('click', () => { sheet.remove(); openMembers(room.id, room.name); });
  const del = sheet.querySelector('#rmDelete');
  if (del) del.addEventListener('click', () => roomAction('delete', room, sheet));
  const leave = sheet.querySelector('#rmLeave');
  if (leave) leave.addEventListener('click', () => roomAction('leave', room, sheet));
}

async function roomAction(action, room, sheet) {
  try {
    await api('/api/rooms/' + action, { method: 'POST', body: JSON.stringify({ room: room.id }) });
    toast(action === 'delete' ? 'اتحذفت' : 'خرجت منها', 'ok');
    if (sheet) sheet.remove();
    switchTab('channels');
    await loadRooms();
    renderChannelsScreen();
  } catch (e) { toast(e.message, 'bad'); }
}

function readImageFile(file, cb) {
  if (!file) return cb(null);
  if (!/^image\//.test(file.type)) return cb(null);
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.width, img.height) || size;
        ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
        cb(canvas.toDataURL('image/jpeg', 0.86));
      } catch (e) { cb(null); }
    };
    img.onerror = () => cb(null);
    img.src = reader.result;
  };
  reader.onerror = () => cb(null);
  reader.readAsDataURL(file);
}

function applyRoomPatch(roomId, patch) {
  ['channels', 'groups'].forEach(key => {
    (state.rooms[key] || []).forEach(r => {
      if (r.id === roomId) Object.assign(r, patch);
    });
  });
  if (state.activeRoom && state.activeRoom.id === roomId) {
    if (patch.name) state.activeRoom.name = patch.name;
    if (patch.picture !== undefined) state.activeRoom.picture = patch.picture;
    const top = $('#chatTopBar');
    if (top) {
      const nameEl = top.querySelector('.header-name');
      if (nameEl && patch.name) nameEl.textContent = patch.name;
      if (patch.picture !== undefined) {
        const av = top.querySelector('.item-avatar');
        if (av) av.outerHTML = roomAvatar({ picture: patch.picture }, 38);
      }
    }
  }
  if (state.activeScreen === 'channels') renderChannelsScreen();
}

function openRoomSettings(room) {
  const old = document.getElementById('roomSettings');
  if (old) { old.remove(); return; }
  const isGroup = room.kind === 'group';
  const sheet = document.createElement('div');
  sheet.className = 'create-sheet';
  sheet.id = 'roomSettings';
  sheet.innerHTML = `
    <div class="cs-card">
      <div class="rs-head">
        <div class="rs-avatar" id="rsAvatar">${room.picture ? `<img src="${escapeHTML(room.picture)}" alt="" onerror="this.style.display='none';this.parentElement.textContent='#'">` : '#'}</div>
        <div class="rs-head-text">
          <div class="cs-title">تعديل ${isGroup ? 'المجموعة' : 'القناة'}</div>
          <div class="cs-sub">الاسم والصورة بيظهروا لكل ${isGroup ? 'الأعضاء' : 'المتابعين'}</div>
        </div>
      </div>
      <label class="field-label">الاسم</label>
      <input class="field" id="rsName" maxlength="60" value="${escapeHTML(room.name || '')}" placeholder="الاسم">
      <label class="field-label">الصورة</label>
      <input class="field" id="rsPic" value="${room.picture && room.picture.indexOf('data:') !== 0 ? escapeHTML(room.picture) : ''}" placeholder="https://example.com/image.png">
      <div class="rs-row">
        <button class="btn-ghost" id="rsUpload" type="button">رفع من الجهاز</button>
        <button class="btn-ghost" id="rsClear" type="button">شيل الصورة</button>
      </div>
      <input type="file" id="rsFile" accept="image/*" class="hidden">
      <div class="cs-note" id="rsNote">صورة مربعة أفضل حاجة. الرفع من الجهاز بيتظبط على 256 بكسل.</div>
      <div class="cs-actions">
        <button class="btn-ghost" id="rsCancel" type="button">إلغاء</button>
        <button class="btn-primary" id="rsSave" type="button">حفظ</button>
      </div>
    </div>`;
  document.body.appendChild(sheet);

  let pendingPic = room.picture || '';
  const avatarEl = sheet.querySelector('#rsAvatar');
  const picInput = sheet.querySelector('#rsPic');
  const fileInput = sheet.querySelector('#rsFile');
  const note = sheet.querySelector('#rsNote');

  const paintAvatar = () => {
    avatarEl.innerHTML = pendingPic
      ? `<img src="${escapeHTML(pendingPic)}" alt="" onerror="this.style.display='none';this.parentElement.textContent='#'">`
      : '#';
  };

  sheet.querySelector('#rsUpload').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    note.textContent = 'جاري تجهيز الصورة…';
    readImageFile(f, (data) => {
      if (!data) { note.textContent = 'مش عارف أقرا الصورة دي، جرّب صورة تانية.'; return; }
      pendingPic = data;
      picInput.value = '';
      paintAvatar();
      note.textContent = 'الصورة جاهزة، اضغط حفظ.';
    });
  });
  picInput.addEventListener('input', () => {
    pendingPic = picInput.value.trim();
    paintAvatar();
    note.textContent = pendingPic ? 'هيتحفظ كرابط صورة.' : 'مفيش صورة، هيفضل #.';
  });
  sheet.querySelector('#rsClear').addEventListener('click', () => {
    pendingPic = '';
    picInput.value = '';
    paintAvatar();
    note.textContent = 'الصورة اتشالت، اضغط حفظ.';
  });
  sheet.querySelector('#rsCancel').addEventListener('click', () => sheet.remove());
  sheet.querySelector('#rsSave').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const name = sheet.querySelector('#rsName').value.trim();
    if (!name) { note.textContent = 'الاسم مينفعش يبقى فاضي.'; return; }
    btn.disabled = true;
    try {
      const d = await api('/api/rooms/update', { method: 'POST', body: JSON.stringify({ room: room.id, name: name, picture: pendingPic }) });
      const updated = d.room || {};
      applyRoomPatch(room.id, { name: updated.name || name, picture: updated.picture !== undefined ? updated.picture : pendingPic });
      sheet.remove();
      toast('اتحفظ', 'ok');
    } catch (err) {
      btn.disabled = false;
      note.textContent = err.message;
    }
  });
}

async function openMembers(roomId, name) {
  const old = document.getElementById('membersSheet');
  if (old) { old.remove(); return; }
  const sheet = document.createElement('div');
  sheet.className = 'members-sheet';
  sheet.id = 'membersSheet';
  sheet.innerHTML = `<div class="ms-head"><span id="msTitle">${escapeHTML(name || '')}</span><button class="icon-btn" id="msClose">×</button></div><div class="ms-body"><div class="empty-state">جاري التحميل…</div></div>`;
  document.getElementById('screen-chat').appendChild(sheet);
  sheet.querySelector('#msClose').addEventListener('click', () => sheet.remove());

  const body = sheet.querySelector('.ms-body');
  const titleEl = sheet.querySelector('#msTitle');

  const paint = async (flash) => {
    let d;
    try {
      d = await api('/api/rooms/members?room=' + encodeURIComponent(roomId));
    } catch (e) {
      body.innerHTML = `<div class="empty-state">${escapeHTML(e.message)}</div>`;
      return;
    }
    const members = d.members || [];
    const kind = d.kind || 'channel';
    const canManage = !!d.can_manage && roomId !== 'general';
    const isGroup = kind === 'group';
    const count = Number(d.followers || members.length);
    titleEl.textContent = roomId === 'general'
      ? 'الأعضاء'
      : (isGroup ? 'الأعضاء' : 'المتابعين') + ' · ' + count;

    const addRow = (canManage && isGroup) ? `
      <div class="ms-add">
        <input class="field" id="msAddInput" placeholder="أضف عضو باليوزرنيم" maxlength="30">
        <button class="btn-primary" id="msAddBtn" type="button">إضافة</button>
      </div>
      <div class="ms-hint" id="msHint"></div>` : '';

    const rows = members.length ? members.map(u => {
      const colorCls = u.name_color ? ((getItemById(u.name_color) || {}).cls || '') : '';
      const frameCls = u.avatar_frame ? ((getItemById(u.avatar_frame) || {}).cls || '') : '';
      const isOwner = u.id === d.owner_id;
      const kick = (canManage && isGroup && !isOwner)
        ? `<button class="ms-kick" data-kick="${escapeHTML(u.id)}" title="طرد">×</button>` : '';
      return `<div class="ms-row" data-user="${escapeHTML(u.id)}">
        <div class="msg-avatar ${frameCls}"><img src="${escapeHTML(getUserAvatar(u))}" alt=""></div>
        <div class="ms-name ${colorCls}"><span class="ms-name-text">${escapeHTML(u.display_name || u.username)}</span>${vCheck(u.verified)}</div>
        ${isOwner ? '<span class="ms-owner">المنشئ</span>' : ''}
        ${kick}
      </div>`;
    }).join('') : '<div class="empty-state">مفيش حد هنا لسه</div>';

    const footer = (canManage && !isGroup)
      ? '<div class="ms-foot">مالك القناة ميقدرش يطرد متابع. المتابعين بيظهروا هنا بس.</div>'
      : '';

    body.innerHTML = addRow + rows + footer;
    if (flash) {
      const hintEl = body.querySelector('#msHint');
      if (hintEl) hintEl.textContent = flash;
    }

    const addBtn = body.querySelector('#msAddBtn');
    if (addBtn) {
      const input = body.querySelector('#msAddInput');
      const hint = body.querySelector('#msHint');
      const doAdd = async () => {
        const q = (input.value || '').trim().replace('@', '');
        if (!q) return;
        addBtn.disabled = true;
        hint.textContent = 'بيدور…';
        try {
          const found = await api('/api/users?q=' + encodeURIComponent(q));
          const hit = (found.users || [])[0];
          if (!hit) { hint.textContent = 'مفيش مستخدم بالاسم ده.'; addBtn.disabled = false; return; }
          await api('/api/rooms/member', { method: 'POST', body: JSON.stringify({ room: roomId, user: hit.id, action: 'add' }) });
          await paint('اتضاف ' + (hit.display_name || hit.username));
        } catch (e) {
          hint.textContent = e.message;
          addBtn.disabled = false;
        }
      };
      addBtn.addEventListener('click', doAdd);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    }

    body.querySelectorAll('[data-kick]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.kick;
        btn.disabled = true;
        try {
          await api('/api/rooms/member', { method: 'POST', body: JSON.stringify({ room: roomId, user: uid, action: 'kick' }) });
          await paint('اتطرد');
        } catch (e) {
          btn.disabled = false;
          const hint = body.querySelector('#msHint');
          if (hint) hint.textContent = e.message;
          else toast(e.message, 'bad');
        }
      });
    });
  };

  await paint();
}

function openCreateRoom(kind) {
  const old = document.getElementById('createSheet');
  if (old) { old.remove(); return; }
  const sheet = document.createElement('div');
  sheet.className = 'create-sheet';
  sheet.id = 'createSheet';
  sheet.innerHTML = `
    <div class="cs-card">
      <div class="cs-title">${kind === 'group' ? 'مجموعة جديدة' : 'قناة جديدة'}</div>
      <input class="field" id="csName" placeholder="الاسم" maxlength="60">
      <input class="field" id="csMembers" placeholder="أعضاء باليوزرنيم، بينهم فاصلة" ${kind === 'group' ? '' : 'style="display:none"'}>
      <div class="cs-actions">
        <button class="btn-ghost" id="csCancel">إلغاء</button>
        <button class="btn-primary" id="csCreate">إنشاء</button>
      </div>
      ${kind === 'channel' ? `<div class="cs-note">${isAdminUser() ? 'بتتنشر فوراً لأنك إدمن.' : 'القناة بتظهر بعد موافقة الإدارة.'}</div>` : ''}
    </div>`;
  document.body.appendChild(sheet);
  sheet.querySelector('#csCancel').addEventListener('click', () => sheet.remove());
  sheet.querySelector('#csCreate').addEventListener('click', async (e) => {
    const name = sheet.querySelector('#csName').value.trim();
    if (!name) return;
    e.target.disabled = true;
    try {
      let members = [];
      if (kind === 'group') {
        const raw = sheet.querySelector('#csMembers').value.split(',').map(x => x.trim()).filter(Boolean);
        for (const uname of raw.slice(0, 20)) {
          try {
            const d = await api('/api/users?q=' + encodeURIComponent(uname.replace('@', '')));
            if (d.users && d.users[0]) members.push(d.users[0].id);
          } catch (err) {}
        }
      }
      const res = await api('/api/rooms', { method: 'POST', body: JSON.stringify({ kind, name, members }) });
      toast(res.pending ? 'اتعملت، وبانتظار موافقة الإدارة' : 'تم الإنشاء', 'ok');
      sheet.remove();
      await loadRooms();
    } catch (err) {
      toast(err.message, 'bad');
      e.target.disabled = false;
    }
  });
}

function renderChatsScreen() {
  const listEl = $('#chatsList');
  if (!listEl) return;
  listEl.innerHTML = `
    <div class="item" onclick="openChat('bot')">
      <div class="item-avatar bot">🤖</div>
      <div class="item-content">
        <div class="item-row-1">
          <span class="item-name">Support Bot <span class="bot-tag">BOT</span></span>
          <span class="item-time">الآن</span>
        </div>
        <div class="item-row-2">
          <span class="item-preview">متاح للمساعدة والإبلاغ</span>
          ${badgeHTML('bot', state.unread.bot)}
        </div>
      </div>
    </div>
    <div class="item" onclick="openChat('general')">
      <div class="item-avatar group">#</div>
      <div class="item-content">
        <div class="item-row-1">
          <span class="item-name">الشات العام <span class="channel-tag">جروب</span></span>
          <span class="item-time">الآن</span>
        </div>
        <div class="item-row-2">
          <span class="item-preview">اضغط للدخول للمحادثة</span>
          ${badgeHTML('public', state.unread.public)}
        </div>
      </div>
    </div>
    <div id="dmsList">
      ${state.dms.length ? state.dms.map(t => `
        <div class="item dm-item" data-peer='${escapeHTML(JSON.stringify({ id: t.peer.id, username: t.peer.username, display_name: t.peer.display_name, picture: t.peer.picture, verified: !!t.peer.verified, name_color: t.peer.name_color, avatar_frame: t.peer.avatar_frame }))}'>
          <div class="item-avatar"><img src="${escapeHTML(getUserAvatar(t.peer))}" alt=""></div>
          <div class="item-content">
            <div class="item-row-1">
              <span class="item-name">${escapeHTML(t.peer.display_name || t.peer.username)}${vCheck(t.peer.verified)}</span>
              <span class="item-time">${t.last_at ? formatTime(t.last_at) : ''}</span>
            </div>
            <div class="item-row-2">
              <span class="item-preview">${escapeHTML((t.last_text || '').slice(0, 60))}</span>
              ${badgeHTML('dm:' + t.peer.id, t.unread)}
            </div>
          </div>
        </div>`).join('') : ''}
    </div>
  `;

  listEl.querySelectorAll('.dm-item').forEach(el => {
    el.addEventListener('click', () => {
      try { openDm(JSON.parse(el.dataset.peer)); } catch (e) {}
    });
  });
  listEl.querySelectorAll('[data-room]').forEach(el => {
    el.addEventListener('click', () => openRoom(el.dataset.room, el.dataset.name));
  });
  listEl.querySelectorAll('[data-new]').forEach(el => {
    el.addEventListener('click', (e) => { e.stopPropagation(); openCreateRoom(el.dataset.new); });
  });
}

/* ---------------- unread counts ---------------- */

function badgeHTML(key, n) {
  const v = Number(n || 0);
  return `<span class="badge${v > 0 ? '' : ' hidden'}" data-badge="${escapeHTML(key)}">${v > 99 ? '99+' : v}</span>`;
}

function roomsUnreadTotal() {
  const m = state.unread.rooms || {};
  return Object.keys(m).reduce((s, k) => s + (Number(m[k]) || 0), 0);
}

function paintUnread() {
  const totals = {
    chats: (state.unread.bot || 0) + (state.unread.public || 0) + (state.unread.dm || 0),
    channels: roomsUnreadTotal(),
    store: 0,
    profile: 0
  };
  $$('.tab-btn').forEach(btn => {
    const n = totals[btn.dataset.tab] || 0;
    let b = btn.querySelector('.nav-badge');
    if (n > 0) {
      if (!b) {
        b = document.createElement('span');
        b.className = 'nav-badge';
        btn.appendChild(b);
      }
      b.textContent = n > 99 ? '99+' : String(n);
    } else if (b) {
      b.remove();
    }
  });
  $$('[data-badge]').forEach(el => {
    const key = el.dataset.badge || '';
    let n = 0;
    if (key === 'bot') n = state.unread.bot || 0;
    else if (key === 'public') n = state.unread.public || 0;
    else if (key.indexOf('room:') === 0) n = (state.unread.rooms || {})[key.slice(5)] || 0;
    else if (key.indexOf('dm:') === 0) {
      const th = state.dms.filter(x => x.peer && x.peer.id === key.slice(3))[0];
      n = th ? Number(th.unread || 0) : 0;
    }
    el.textContent = n > 99 ? '99+' : String(n || 0);
    el.classList.toggle('hidden', !(n > 0));
  });
}

async function loadUnread() {
  try {
    const d = await api('/api/unread');
    state.unread = {
      bot: Number(d.bot || 0),
      public: Number(d.public || 0),
      dm: Number(d.dm || 0),
      rooms: d.rooms || {}
    };
  } catch (e) { /* keep the last known counts */ }
  paintUnread();
}

function markRead(scope, id, at) {
  const stamp = at || Date.now();
  if (scope === 'bot') state.unread.bot = 0;
  else if (scope === 'public') state.unread.public = 0;
  else if (scope === 'room' && id) {
    if (state.unread.rooms) delete state.unread.rooms[id];
  }
  paintUnread();
  return api('/api/read', { method: 'POST', body: JSON.stringify({ scope: scope, id: id || '', at: stamp }) }).catch(() => {});
}

const BOT_CARDS = {
  points_added:  { cls: 'k-points',  title: 'تم استلام هدية من الإدارة', icon: '<path d="M20 12v9H4v-9"/><path d="M2 7h20v5H2z"/><path d="M12 21V7"/><path d="M12 7S9.5 3 7.5 3 4.5 5 6 7h6z"/><path d="M12 7s2.5-4 4.5-4S19.5 5 18 7h-6z"/>' },
  gift:          { cls: 'k-points',  title: 'تم استلام هدية من الإدارة', icon: '<path d="M20 12v9H4v-9"/><path d="M2 7h20v5H2z"/><path d="M12 21V7"/><path d="M12 7S9.5 3 7.5 3 4.5 5 6 7h6z"/><path d="M12 7s2.5-4 4.5-4S19.5 5 18 7h-6z"/>' },
  verified:      { cls: 'k-verified', title: 'تم توثيق حسابك', icon: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z"/><path d="M9 12l2 2 4-4"/>' },
  ticket_replied:{ cls: 'k-ticket',  title: 'تم الرد على تذكرتك', icon: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>' },
  ticket_created:{ cls: 'k-ticket',  title: 'تذكرة جديدة', icon: '<path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z"/>' },
  admin_message: { cls: 'k-admin',   title: 'رسالة من الإدارة', icon: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>' },
  welcome:       { cls: 'k-welcome', title: 'أهلاً بيك', icon: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><circle cx="9" cy="10" r="1"/><circle cx="15" cy="10" r="1"/>' },
  channel_approved: { cls: 'k-verified', title: 'قناتك اتفعلت', icon: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>' },
  channel_rejected: { cls: 'k-ticket', title: 'قناتك اترفضت', icon: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>' },
  channel_banned:   { cls: 'k-blocked', title: 'اتحظرت قناتك', icon: '<rect x="4.5" y="10.6" width="15" height="9.9" rx="2.6"/><path d="M8 10.6V7.2a4 4 0 0 1 8 0v3.4"/>' },
  channel_unbanned: { cls: 'k-verified', title: 'اتفك الحظر عن قناتك', icon: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z"/><path d="M9 12l2 2 4-4"/>' }
};

function botCardHTML(kind, content) {
  const card = BOT_CARDS[kind];
  if (!card) return null;
  const lines = String(content || '').split('\n');
  const first = lines[0] || '';
  const rest = lines.slice(1).join(' ').trim();
  const norm = (t) => String(t || '').replace(/[^\u0600-\u06FF\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const sameAsTitle = norm(first) && norm(card.title) && (norm(first).indexOf(norm(card.title).slice(0, 10)) === 0);
  const body = sameAsTitle ? rest : (rest ? first + ' ' + rest : first);
  return `
    <div class="bot-card ${card.cls}">
      <div class="bc-top">
        <span class="bc-icon"><svg viewBox="0 0 24 24">${card.icon}</svg></span>
        <span class="bc-title">${escapeHTML(card.title)}</span>
      </div>
      ${body ? `<div class="bc-text">${escapeHTML(body)}</div>` : ''}
    </div>`;
}

function renderMessage(m, isBotMsg, opts) {
  const o = opts || {};
  if (!m || !m.id) return;
  if (state.messages.has(m.id)) return;
  
  const isOwn = !isBotMsg && m.user_id === state.me.id;
  const el = document.createElement('div');
  el.className = 'msg ' + (isOwn ? 'own' : 'other');
  el.dataset.id = m.id;
  
  let avatarHTML = '';
  let authorHTML = '';
  
  if (!isOwn) {
    const avatarSrc = isBotMsg ? getBotAvatar() : getUserAvatar(m);
    const frameCls = (!isBotMsg && m.avatar_frame) ? (getItemById(m.avatar_frame)?.cls || '') : '';
    avatarHTML = `<div class="msg-avatar ${frameCls}"><img src="${escapeHTML(avatarSrc)}" alt=""></div>`;
    
    if (!isBotMsg) {
      const colorCls = m.name_color ? (getItemById(m.name_color)?.cls || '') : '';
      authorHTML = `<div class="msg-author ${colorCls}" onclick="viewUserProfile('${m.user_id}')"><span class="author-name">${escapeHTML(m.display_name || m.username || 'User')}</span>${vCheck(m.verified)}</div>`;
    } else {
      authorHTML = `<div class="msg-author" style="color:var(--ok)">Support Bot</div>`;
    }
  }
  
  let replyHTML = '';
  if (m.reply_to && state.messages.has(m.reply_to)) {
    const parent = state.messages.get(m.reply_to);
    replyHTML = `
      <div class="msg-reply-preview" onclick="scrollToMsg('${parent.id}')">
        <span class="rp-name">${escapeHTML(parent.display_name || parent.username || 'User')}${vCheck(parent.verified)}</span>
        <span class="rp-text">${escapeHTML(parent.content || '')}</span>
      </div>
    `;
  }
  
  let buttonsHTML = '';
  if (m.buttons && Array.isArray(m.buttons) && m.buttons.length > 0) {
    buttonsHTML = '<div style="display:flex;flex-direction:column;gap:6px;margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">';
    m.buttons.forEach(b => {
      buttonsHTML += `<button class="bot-action-btn" onclick="handleBotButton('${b.action}', '${m.id}')" style="margin:0;">
        <div class="bot-action-icon">${b.icon || ''}</div>
        <div class="bot-action-title">${escapeHTML(b.text)}</div>
      </button>`;
    });
    buttonsHTML += '</div>';
  }
  
  const reactionsHTML = (m.reactions && m.reactions.length)
    ? `<div class="msg-reactions">${m.reactions.map(r => `<button class="react" data-emoji="${escapeHTML(r.emoji)}">${escapeHTML(r.emoji)}<span>${r.count}</span></button>`).join('')}</div>`
    : '';

  const cardHTML = (isBotMsg && m.kind) ? botCardHTML(m.kind, m.content) : null;
  const contentHTML = escapeHTML(m.content || '').replace(/\n/g, '<br>');
  const clickAttr = (!isBotMsg) ? `onclick="setReply('${m.id}')"` : '';
  
  el.innerHTML = `
    ${avatarHTML}
    <div class="msg-body">
      ${authorHTML}
      ${cardHTML ? cardHTML : `<div class="msg-bubble" ${clickAttr}>
        ${replyHTML}
        ${contentHTML}
        ${buttonsHTML}
      </div>`}
      ${reactionsHTML}
      <div class="msg-time">${formatTime(m.created_at || Date.now())}${state.activeRoom ? '<button class="react-add" title="تفاعل">+</button>' : ''}</div>
    </div>
  `;
  
  const addBtn = el.querySelector('.react-add');
  if (addBtn) {
    addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const existing = document.getElementById('quickReact');
      if (existing) existing.remove();
      const strip = document.createElement('div');
      strip.className = 'quick-react';
      strip.id = 'quickReact';
      ['👍','❤️','😂','🔥','🙏','👀','🎉','💯'].forEach(em => {
        const b = document.createElement('button');
        b.textContent = em;
        b.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          strip.remove();
          try {
            await api('/api/reactions', { method: 'POST', body: JSON.stringify({ messageId: m.id, roomId: state.activeRoom.id, emoji: em }) });
            await loadRoomMessages();
          } catch (err) { toast(err.message, 'bad'); }
        });
        strip.appendChild(b);
      });
      document.getElementById('screen-chat').appendChild(strip);
    });
  }

  el.querySelectorAll('.react').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!state.activeRoom) return;
      try {
        await api('/api/reactions', { method: 'POST', body: JSON.stringify({ messageId: m.id, roomId: state.activeRoom.id, emoji: btn.dataset.emoji }) });
        await loadRoomMessages();
      } catch (err) { toast(err.message, 'bad'); }
    });
  });

  const container = $('#messages');
  if (container) {
    if (o.prepend) container.insertBefore(el, container.firstChild);
    else container.appendChild(el);
  }
  state.messages.set(m.id, m);

  if (o.prepend || o.quiet) return;
  requestAnimationFrame(() => {
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  });
}

function scrollToMsg(id) {
  const el = document.querySelector('.msg[data-id="' + id + '"]');
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const bubble = el.querySelector('.msg-bubble');
  if (bubble) {
    bubble.classList.remove('msg-flash');
    void bubble.offsetWidth;
    bubble.classList.add('msg-flash');
    setTimeout(() => bubble.classList.remove('msg-flash'), 1400);
  }
}

async function loadMessages() {
  if (state.activeScreen !== 'chat') return;
  if (state.activeChat !== 'general') return;
  
  try {
    const url = state.lastTimestamp > 0
      ? '/api/messages?after=' + state.lastTimestamp
      : '/api/messages?limit=50';
    const data = await api(url);
    
    state.chatOpen = data.chat_open;
    const closedBanner = $('#chatClosedBanner');
    if (closedBanner) closedBanner.classList.toggle('hidden', state.chatOpen);
    
    const inputEl = $('#messageInput');
    const sendBtn = $('#sendBtn');
    if (!state.chatOpen) {
      if (inputEl) inputEl.disabled = true;
      if (sendBtn) sendBtn.disabled = true;
    } else if (!state.me.muted) {
      if (inputEl) inputEl.disabled = false;
      if (sendBtn) sendBtn.disabled = false;
    }
    
    if (!data.messages || data.messages.length === 0) return;
    
    if (state.lastTimestamp === 0) {
      const container = $('#messages');
      if (container) container.innerHTML = '';
      state.messages = new Map();
    }
    
    data.messages.forEach(m => renderMessage(m, false));
    
    if (data.messages.length > 0) {
      state.lastTimestamp = data.messages[data.messages.length - 1].created_at;
      markRead('public', '', state.lastTimestamp);
    }
  } catch (e) {
    if (e.message !== 'Banned') console.error('Load messages:', e.message);
  }
}

async function sendMessage() {
  if (state.isSending) return;
  const inputEl = $('#messageInput');
  if (!inputEl) return;
  const content = inputEl.value.trim();
  if (!content) return;
  
  if (state.activeChat === 'bot') {
    return handleBotMessage(content);
  }
  
  if (state.me.muted) { toast('أنت مكتوم ولا يمكنك الإرسال', 'bad'); return; }
  if (!state.chatOpen) { toast('الشات مغلق حالياً', 'bad'); return; }

  /* rate limit: one message every 3 seconds in the public room */
  if (state.activeChat === 'general' && !state.activeRoom) {
    const wait = 3000 - (Date.now() - state.lastSentAt);
    if (wait > 0) {
      toast('استنى ' + Math.ceil(wait / 1000) + ' ثانية بين الرسايل', 'bad');
      return;
    }
  }
  
  state.isSending = true;
  const sendBtn = $('#sendBtn');
  if (sendBtn) sendBtn.disabled = true;
  
  try {
    const body = { content };
    if (state.replyTarget) body.reply_to = state.replyTarget.id;

    const endpoint = (state.activeRoom && state.activeRoom.dm)
      ? '/api/dms'
      : (state.activeRoom ? '/api/rooms/messages?room=' + encodeURIComponent(state.activeRoom.id) : '/api/messages');
    const postBody = (state.activeRoom && state.activeRoom.dm)
      ? JSON.stringify({ to: state.activeRoom.peer.id, content: body.content })
      : JSON.stringify(body);
    const data = await api(endpoint, { method: 'POST', body: postBody });
    
    state.lastSentAt = Date.now();
    inputEl.value = '';
    inputEl.style.height = 'auto';
    cancelReply();
    stopLocalTyping();
    renderMessage(data.message, false);
    
    if (data.new_points !== undefined && data.new_points !== null) {
      state.me.points = data.new_points;
      saveMe();
      updatePointsUI();
    }
    
    if (state.chatChannel && state.ablyConnected) {
      state.chatChannel.publish('new-message', data.message).catch(() => {});
    }
  } catch (e) {
    toast(e.message, 'bad');
  } finally {
    state.isSending = false;
    if (sendBtn) sendBtn.disabled = false;
  }
}

function setReply(id) {
  if (state.activeChat === 'bot') return;
  const m = state.messages.get(id);
  if (!m) return;
  state.replyTarget = m;
  const nameEl = $('#replyName');
  const textEl = $('#replyText');
  const barEl = $('#replyBar');
  if (nameEl) nameEl.textContent = m.display_name || m.username || 'User';
  if (textEl) textEl.textContent = m.content || '';
  if (barEl) barEl.classList.remove('hidden');
  const inputEl = $('#messageInput');
  if (inputEl) inputEl.focus();
}

function cancelReply() {
  state.replyTarget = null;
  const barEl = $('#replyBar');
  if (barEl) barEl.classList.add('hidden');
}

let botConfig = null;

async function loadBotConfig() {
  try {
    const d = await api('/api/bot/config');
    botConfig = d.config || null;
  } catch (e) { botConfig = null; }
}

function botWelcomeText() {
  const name = state.me.display_name || state.me.username;
  const t = (botConfig && botConfig.welcome) || 'أهلاً بيك يا {name}! 👋\nأنا Support Bot. إزاي أقدر أساعدك النهارده؟';
  return t.replace('{name}', name);
}

function botCanned() {
  return (botConfig && Array.isArray(botConfig.canned) && botConfig.canned.length)
    ? botConfig.canned
    : [
        { q: 'كيف أكسب نقاط؟', a: '💡 +5 نقاط مع كل رسالة، ومكافأة يومية من تسجيل الحضور، ومكافآت من الإدارة.' },
        { q: 'إزاي أغير اسمي؟', a: '✏️ من حسابي ثم تعديل الملف، وغيّر الاسم واضغط حفظ.' },
        { q: 'إزاي أشوف تذاكراتي؟', a: '🎫 من حسابي ثم تذاكراتي، هتلاقي كل تذاكرك وحالتها.' }
      ];
}

async function initBotChat() {
  const container = $('#messages');
  if (container) container.innerHTML = '';

  let history = [];
  try {
    const d = await api('/api/bot/messages');
    history = d.messages || [];
  } catch (e) { history = []; }

  if (history.length) {
    history.forEach(m => {
      const isUser = m.kind === 'user';
      renderMessage({
        id: m.id,
        user_id: isUser ? state.me.id : 'bot',
        content: m.content,
        kind: m.kind || '',
        created_at: m.created_at
      }, !isUser);
    });
    return;
  }

  const welcome = {
    id: 'bot-welcome-' + Date.now(),
    user_id: 'bot',
    content: botWelcomeText(),
    created_at: Date.now(),
    buttons: [
      { text: 'إبلاغ عن مشكلة', icon: '🚨', action: 'report' },
      { text: 'اقتراح ميزة', icon: '💡', action: 'suggest' },
      { text: 'أسئلة شائعة', icon: '❓', action: 'faq' }
    ]
  };
  renderMessage(welcome, true);
}

function handleBotButton(action, msgId) {
  const labels = {
    report: 'أريد الإبلاغ عن مشكلة',
    suggest: 'لدي اقتراح',
    faq: 'أسئلة شائعة',
    faq_points: 'كيف أكسب نقاط؟',
    faq_username: 'إزاي أغير اسمي؟',
    faq_tickets: 'إزاي أشوف تذاكراتي؟',
    back: 'رجوع للقائمة'
  };
  
  const fakeMsg = {
    id: generateLocalId('u'),
    user_id: state.me.id,
    content: labels[action] || action,
    created_at: Date.now()
  };
  renderMessage(fakeMsg, false);
  api('/api/bot/messages', { method: 'POST', body: JSON.stringify({ content: fakeMsg.content, kind: 'user' }) }).catch(() => {});

  const inputEl = $('#messageInput');
  if (inputEl) inputEl.value = '';
  
  setTimeout(() => {
    if (action === 'report') {
      state.botFlow = 'report';
      botReply('تمام! اكتب تفاصيل المشكلة اللي بتواجهك بالظبط 👇\n(هنراجعها ونرد عليك في أقرب وقت)');
    } else if (action === 'suggest') {
      state.botFlow = 'suggest';
      botReply('جميل! اكتب اقتراحك بالتفصيل 👇\n(اقتراحاتك بتساعدنا نطور مجلس)');
    } else if (action === 'faq') {
      const items = botCanned().slice(0, 5).map((c, i) => ({ text: c.q, icon: '💬', action: 'faq_' + i }));
      items.push({ text: 'رجوع', icon: '⬅️', action: 'back' });
      botReply('اختار السؤال اللي محتاج مساعدة فيه:', true, items);
    } else if (action.indexOf('faq_') === 0 && /^faq_\d+$/.test(action)) {
      state.botFlow = null;
      const item = botCanned()[Number(action.slice(4))];
      botReply(item ? item.a : 'مش لاقي الإجابة، جرّب تكتب سؤالك تاني.');
    } else if (action === 'faq_points') {
      state.botFlow = null;
      botReply('💡 كيف أكسب نقاط؟\n\n• +5 نقاط مع كل رسالة في الشات\n• مكافآت يومية من تسجيل الحضور\n• مكافآت من المطور\n\nرصيدك الحالي: ' + Number(state.me.points).toLocaleString() + ' 🪙');
    } else if (action === 'faq_username') {
      state.botFlow = null;
      botReply('✏️ إزاي أغير اسمي؟\n\n• روح لتاب "حسابي"\n• اضغط "تعديل الملف"\n• غيّر الاسم واضغط "حفظ"');
    } else if (action === 'faq_tickets') {
      state.botFlow = null;
      botReply('🎫 إزاي أشوف تذاكراتي؟\n\nروح لتاب "حسابي" → "تذاكراتي"\nهتلاقي كل تذاكرك وحالتها.');
    } else if (action === 'back') {
      state.botFlow = null;
      initBotChat();
    }
  }, 400);
}

async function handleBotMessage(text) {
  const fakeMsg = {
    id: generateLocalId('u'),
    user_id: state.me.id,
    content: text,
    created_at: Date.now()
  };
  renderMessage(fakeMsg, false);
  
  const inputEl = $('#messageInput');
  if (inputEl) inputEl.value = '';
  
  if (state.botFlow === 'report' || state.botFlow === 'suggest') {
    const type = state.botFlow === 'report' ? 'report' : 'suggestion';
    state.botFlow = null;
    try {
      const res = await api('/api/support/ticket', {
        method: 'POST',
        body: JSON.stringify({ type, content: text })
      });
      setTimeout(() => {
        botReply('✅ تم استلام رسالتك بنجاح!\nرقم التذكرة: ' + res.ticket_id + '\nهنرد عليك في أقرب وقت. شكراً لمساعدتك! 🙏');
      }, 800);
    } catch (e) {
      setTimeout(() => {
        botReply('حصل خطأ في إرسال التذكرة. جرب تاني.');
      }, 800);
    }
  } else {
    const hit = matchCanned(text);
    if (hit) {
      setTimeout(() => botReply(hit.a), 500);
    } else {
      setTimeout(() => {
        botReply('مش متأكد إني فهمت. تقدر تختار من الأزرار، أو أكتبلك تذكرة تتابعها مع الإدارة 👇', true, [
          { text: 'إبلاغ عن مشكلة', icon: '🚨', action: 'report' },
          { text: 'اقتراح ميزة', icon: '💡', action: 'suggest' },
          { text: 'أسئلة شائعة', icon: '❓', action: 'faq' }
        ]);
      }, 700);
    }
  }
}

function botReply(text, withButtons, buttons) {
  const typingId = generateLocalId('typing-bot');
  const typingEl = document.createElement('div');
  typingEl.id = typingId;
  typingEl.className = 'msg other';
  typingEl.innerHTML = `
    <div class="msg-avatar"><img src="${getBotAvatar()}" alt=""></div>
    <div class="msg-body">
      <div class="msg-author" style="color:var(--ok)">Support Bot</div>
      <div class="msg-bubble">
        <span class="typing-dots"><span></span><span></span><span></span></span>
      </div>
    </div>
  `;
  
  const container = $('#messages');
  if (container) {
    container.appendChild(typingEl);
    container.scrollTop = container.scrollHeight;
  }
  
  setTimeout(() => {
    const te = document.getElementById(typingId);
    if (te) te.remove();
    
    const msg = {
      id: generateLocalId('b'),
      user_id: 'bot',
      content: text,
      created_at: Date.now(),
      buttons: withButtons ? buttons : null
    };
    renderMessage(msg, true);
    api('/api/bot/messages', { method: 'POST', body: JSON.stringify({ content: text, kind: 'bot' }) }).catch(() => {});
  }, 1100);
}

async function viewUserProfile(userId) {
  if (!userId) return;
  if (userId === state.me.id) {
    switchTab('profile');
    return;
  }
  
  try {
    const data = await api('/api/users?id=' + encodeURIComponent(userId));
    const u = data.user;
    state.viewedUserId = userId;
    
    const owned = parseOwnedItems(u.owned_items);
    const avatar = getUserAvatar(u);
    const nameCls = u.name_color ? (getItemById(u.name_color)?.cls || '') : '';
    const frameCls = u.avatar_frame ? (getItemById(u.avatar_frame)?.cls || '') : '';
    const days = daysSince(u.created_at);
    
    const content = $('#userProfileContent');
    if (!content) return;
    
    content.innerHTML = `
      <div class="profile-hero">
        <div class="profile-cover"></div>
        <div class="profile-body">
          <div class="profile-head">
            <div class="avatar-wrapper">
              <div class="avatar-ring"></div>
              <img class="avatar-img ${frameCls}" src="${escapeHTML(avatar)}" alt="">
            </div>
            <div class="profile-info">
              <div class="name-container">
                <div class="name-text ${nameCls}">${escapeHTML(u.display_name || u.username)}</div>
                <div class="name-shine ${nameCls}">${escapeHTML(u.display_name || u.username)}</div>
                ${vCheck(u.verified, 'lg')}
              </div>
              <div class="username">@${escapeHTML(u.username)}</div>
              <div class="role-chip">${getRoleLabel(u.role)}</div>
            </div>
          </div>
          <div class="bio-block">
            <span class="bio-label">Bio</span>
            ${u.bio ? escapeHTML(u.bio) : 'لا يوجد بايو بعد.'}
          </div>
          <div class="profile-stats">
            <div class="stat">
              <div class="stat-val">${Number(u.points || 0).toLocaleString()}</div>
              <div class="stat-lbl">نقاط</div>
            </div>
            <div class="stat">
              <div class="stat-val">${days}</div>
              <div class="stat-lbl">يوم</div>
            </div>
            <div class="stat">
              <div class="stat-val">${owned.length}</div>
              <div class="stat-lbl">مشتريات</div>
            </div>
          </div>
        </div>
      </div>
    `;
    switchTabDirect('user-profile');
  } catch (e) {
    toast(e.message, 'bad');
  }
}

async function initAbly() {
  try {
    state.ablyClient = new Ably.Realtime({
      authCallback: async (tokenParams, callback) => {
        try {
          const r = await api('/api/ably-token');
          callback(null, r.tokenRequest);
        } catch (err) {
          callback(err, null);
        }
      },
      clientId: state.me.id
    });
    
    state.chatChannel = state.ablyClient.channels.get('majlis-chat');
    await state.chatChannel.subscribe('new-message', (msg) => {
      if (state.activeChat === 'general' && !state.messages.has(msg.data.id)) {
        const container = $('#messages');
        const wasAtBottom = container
          ? (container.scrollHeight - container.scrollTop - container.clientHeight) < 100
          : false;
        renderMessage(msg.data, false);
        if (wasAtBottom && container) {
          container.scrollTop = container.scrollHeight;
        }
      }
      if (state.activeChat === 'general') markRead('public', '', (msg.data && msg.data.created_at) || Date.now());
      else loadUnread();
    });
    
    state.chatChannel.subscribe('typing-start', (msg) => {
      if (msg.data.user_id === state.me.id) return;
      state.typingUsers.set(msg.data.user_id, msg.data.display_name || 'شخص');
      renderTypingIndicator();
      clearTimeout(state.typingUsers.get(msg.data.user_id + '_timer'));
      state.typingUsers.set(msg.data.user_id + '_timer', setTimeout(() => {
        state.typingUsers.delete(msg.data.user_id);
        renderTypingIndicator();
      }, 5000));
    });
    
    state.chatChannel.subscribe('typing-stop', (msg) => {
      state.typingUsers.delete(msg.data.user_id);
      renderTypingIndicator();
    });
    
    state.settingsChannel = state.ablyClient.channels.get('majlis-settings');
    state.settingsChannel.subscribe('chat-toggle', (msg) => {
      state.chatOpen = msg.data.chatOpen;
      if (state.activeChat === 'general') {
        const closedBanner = $('#chatClosedBanner');
        if (closedBanner) closedBanner.classList.toggle('hidden', state.chatOpen);
        toast(state.chatOpen ? 'تم فتح الشات' : 'تم إغلاق الشات', state.chatOpen ? 'ok' : 'bad');
      }
    });
    
    state.userChannel = state.ablyClient.channels.get('user-' + state.me.id);
    state.userChannel.subscribe('account-update', (msg) => {
      const ev = msg.data;
      if (ev.type === 'banned') {
        toast('تم حظرك من قبل الإدارة', 'bad');
        setTimeout(() => {
          localStorage.clear();
          window.location.replace('/');
        }, 2000);
      }
      if (ev.type === 'muted') {
        state.me.muted = ev.value;
        saveMe();
        toast(ev.value ? 'تم كتمك' : 'تم إلغاء الكتم', ev.value ? 'bad' : 'ok');
        if (state.activeChat === 'general') {
          const inputEl = $('#messageInput');
          const sendBtn = $('#sendBtn');
          if (inputEl) {
            inputEl.disabled = ev.value;
            inputEl.placeholder = ev.value ? 'أنت مكتوم' : 'اكتب رسالة...';
          }
          if (sendBtn) sendBtn.disabled = ev.value;
        }
      }
      if (ev.type === 'role') {
        state.me.role = ev.value;
        state.me.isAdmin = ev.value === 'admin' || ev.value === 'owner';
        saveMe();
        toast('تم تحديث صلاحياتك', 'ok');
      }
      if (ev.type === 'notification') {
        if (state.activeChat === 'bot') {
          renderMessage({ id: generateLocalId('bn'), user_id: 'bot', kind: ev.kind || 'admin_message', content: (ev.title ? ev.title + '\n' : '') + (ev.body || ''), created_at: Date.now() }, true);
          markRead('bot');
        } else {
          loadUnread();
        }
        return;
      }
      if (ev.type === 'dm') {
        loadDms();
        loadUnread();
        return;
      }
      if (ev.type === 'points_added') {
        state.me.points = Number(state.me.points || 0) + Number(ev.value || 0);
        saveMe();
        updatePointsUI();
        return;
      }
      if (ev.type === 'verified') {
        state.me.verified = !!ev.value;
        saveMe();
      }
    });
    
    state.ablyConnected = true;
  } catch (e) {
    console.error('Ably init:', e.message);
  }
}

function renderTypingIndicator() {
  const names = Array.from(state.typingUsers.values()).filter(v => typeof v === 'string');
  const typingBar = $('#typingBar');
  if (!names.length) {
    if (typingBar) typingBar.classList.add('hidden');
    return;
  }
  const text = names.length === 1 ? `${names[0]} يكتب` : `${names.length} أشخاص يكتبون`;
  const content = $('#typingContent');
  if (content) {
    content.innerHTML = `<span>${escapeHTML(text)}</span><span class="typing-dots"><span></span><span></span><span></span></span>`;
  }
  if (typingBar) typingBar.classList.remove('hidden');
}

function handleLocalTyping() {
  if (state.activeChat !== 'general') return;
  if (!state.chatChannel) return;
  if (!state.ablyConnected) return;
  const inputEl = $('#messageInput');
  if (!inputEl) return;
  const hasText = inputEl.value.trim().length > 0;
  
  if (!hasText && state.myTypingActive) {
    state.myTypingActive = false;
    state.chatChannel.publish('typing-stop', { user_id: state.me.id }).catch(() => {});
    clearTimeout(state.myTypingTimer);
  } else if (hasText && !state.myTypingActive) {
    state.myTypingActive = true;
    state.chatChannel.publish('typing-start', {
      user_id: state.me.id,
      display_name: state.me.display_name || state.me.username
    }).catch(() => {});
    state.myTypingTimer = setTimeout(() => {
      state.myTypingActive = false;
      state.chatChannel.publish('typing-stop', { user_id: state.me.id }).catch(() => {});
    }, 4000);
  }
}

function stopLocalTyping() {
  if (!state.myTypingActive) return;
  state.myTypingActive = false;
  clearTimeout(state.myTypingTimer);
  if (state.chatChannel && state.ablyConnected) {
    state.chatChannel.publish('typing-stop', { user_id: state.me.id }).catch(() => {});
  }
}

async function performSearch(query) {
  const resultsEl = $('#searchResults');
  if (!resultsEl) return;
  if (!query.trim()) {
    resultsEl.classList.add('hidden');
    resultsEl.innerHTML = '';
    return;
  }

  try {
    const data = await api('/api/users/search?q=' + encodeURIComponent(query));
    resultsEl.classList.remove('hidden');

    if (!data.users || data.users.length === 0) {
      resultsEl.innerHTML = `<div class="sr-empty">مفيش حد بالاسم ده</div>`;
      return;
    }

    resultsEl.innerHTML = data.users.map(u => {
      const avatar = getUserAvatar(u);
      const frameCls = u.avatar_frame ? (getItemById(u.avatar_frame) || {}).cls || '' : '';
      const colorCls = u.name_color ? (getItemById(u.name_color) || {}).cls || '' : '';
      return `
        <div class="search-result-item" data-dm="${escapeHTML(u.id)}">
          <div class="msg-avatar ${frameCls}" style="width:32px;height:32px;margin:0;"><img src="${escapeHTML(avatar)}" alt=""></div>
          <div class="sr-body">
            <div class="sr-name ${colorCls}">${escapeHTML(u.display_name || u.username)}${vCheck(u.verified)}</div>
            <div class="sr-user">@${escapeHTML(u.username)}</div>
          </div>
          <button class="sr-open">مراسلة</button>
        </div>
      `;
    }).join('');

    resultsEl.querySelectorAll('[data-dm]').forEach(el => {
      el.addEventListener('click', () => {
        const u = (data.users || []).filter(x => x.id === el.dataset.dm)[0];
        resultsEl.classList.add('hidden');
        const si = $('#globalSearch');
        if (si) si.value = '';
        if (u) openDm(u);
      });
    });
  } catch (e) {
    console.error('Search:', e.message);
  }
}

async function renderProfileScreen() {
  try {
    const data = await api('/api/users/me');
    const fresh = data.user;
    state.me = { ...state.me, ...fresh };
    state.ownedItems = parseOwnedItems(fresh.owned_items);
    saveMe();
  } catch (e) {}
  
  const u = state.me;
  const avatar = getUserAvatar(u);
  const nameCls = u.name_color ? (getItemById(u.name_color)?.cls || '') : '';
  const frameCls = u.avatar_frame ? (getItemById(u.avatar_frame)?.cls || '') : '';
  const days = daysSince(u.created_at || Date.now());
  
  const today = new Date().toISOString().slice(0, 10);
  const lastCheckin = Number(u.last_checkin || 0);
  const lastDate = lastCheckin ? new Date(lastCheckin).toISOString().slice(0, 10) : '';
  const checkedInToday = lastDate === today;
  const streak = Number(u.streak || 0);
  const isAdmin = u.isAdmin || u.role === 'admin' || u.role === 'owner';
  
  const content = $('#myProfileContent');
  if (!content) return;
  
  content.innerHTML = `
    <div class="profile-hero">
      <div class="profile-cover"></div>
      <div class="profile-body">
        <div class="profile-head">
          <div class="avatar-wrapper" id="myAvatarWrapper">
            <div class="avatar-ring"></div>
            <img class="avatar-img ${frameCls}" id="myAvatarImg" src="${escapeHTML(avatar)}" alt="">
            <div class="star star-1">✦</div>
            <div class="star star-2">✦</div>
          </div>
          <div class="profile-info">
            <div class="name-container">
              <div class="name-text ${nameCls}" id="myName">${escapeHTML(u.display_name || u.username)}</div>
              <div class="name-shine ${nameCls}" id="myNameShine">${escapeHTML(u.display_name || u.username)}</div>
              ${vCheck(u.verified, 'lg')}
            </div>
            <div class="username" id="myUsername">@${escapeHTML(u.username)}</div>
            <div class="role-chip" id="myRole">${getRoleLabel(u.role)}</div>
          </div>
        </div>
        <div class="bio-block">
          <span class="bio-label">Bio</span>
          <span id="myBio">${u.bio ? escapeHTML(u.bio) : 'لا يوجد بايو بعد.'}</span>
        </div>
        <div class="profile-stats">
          <div class="stat"><div class="stat-val" id="myPoints">${Number(u.points || 0).toLocaleString()}</div><div class="stat-lbl">نقاط</div></div>
          <div class="stat"><div class="stat-val">${days}</div><div class="stat-lbl">يوم</div></div>
          <div class="stat"><div class="stat-val">${state.ownedItems.length}</div><div class="stat-lbl">مشتريات</div></div>
        </div>
      </div>
    </div>
    
    <div class="daily-card">
      <div class="daily-header">
        <div class="daily-title">🔥 تسجيل الحضور</div>
        <div class="daily-streak">${streak} ${streak === 1 ? 'يوم' : 'أيام'}</div>
      </div>
      <button class="daily-btn" id="checkinBtn" ${checkedInToday ? 'disabled' : ''}>
        ${checkedInToday ? '✓ تم تسجيل الحضور اليوم' : 'سجّل حضورك دلوقتي'}
      </button>
    </div>
    
    <div class="profile-menu">
      <div class="menu-section-title">👤 حسابي</div>
      <button class="menu-btn" onclick="openEditProfile()">
        <div class="menu-icon"><svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></div>
        <div class="menu-text">تعديل الملف</div>
      </button>
      <button class="menu-btn" onclick="openTicketsScreen()">
        <div class="menu-icon"><svg viewBox="0 0 24 24"><path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z"/></svg></div>
        <div class="menu-text">تذاكراتي</div>
      </button>
      ${isAdmin ? `
        <button class="menu-btn" onclick="window.location.href='/mjpanel-x9k3q7'">
          <div class="menu-icon"><svg viewBox="0 0 24 24"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/></svg></div>
          <div class="menu-text">لوحة الأدمن</div>
        </button>
      ` : ''}
      <button class="menu-btn danger" id="logoutBtn">
        <div class="menu-icon"><svg viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg></div>
        <div class="menu-text">تسجيل الخروج</div>
      </button>
    </div>
  `;
  
  const checkinBtn = $('#checkinBtn');
  if (checkinBtn) checkinBtn.addEventListener('click', handleCheckin);
  
  const logoutBtn = $('#logoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', () => {
    localStorage.clear();
    window.location.replace('/');
  });
  
  startStars();
  updatePointsUI();
}

async function handleCheckin() {
  const btn = $('#checkinBtn');
  if (btn) btn.disabled = true;
  
  try {
    const data = await api('/api/checkin', { method: 'POST', body: '{}' });
    state.me.streak = data.streak;
    state.me.last_checkin = Date.now();
    state.me.points = data.new_points;
    saveMe();
    updatePointsUI();
    toast(`+${data.reward} نقطة! 🔥 يوم ${data.streak}`, 'ok');
    renderProfileScreen();
  } catch (e) {
    toast(e.message, 'bad');
    if (btn) btn.disabled = false;
  }
}

const STORE_TIERS = {
  common:    { label: 'عادي',   cls: 't-common' },
  rare:      { label: 'نادر',   cls: 't-rare' },
  epic:      { label: 'ملحمي',  cls: 't-epic' },
  legendary: { label: 'أسطوري', cls: 't-legend' }
};

function storeTier(price) {
  if (price >= 2500) return 'legendary';
  if (price >= 1800) return 'epic';
  if (price >= 1000) return 'rare';
  return 'common';
}

function storePreview(item, big) {
  if (item.type === 'name') {
    return `<div class="store-preview ${item.cls}${big ? ' is-big' : ''}">B7R</div>`;
  }
  return `<div class="store-preview${big ? ' is-big' : ''}"><div class="frame-preview-circle ${item.cls}">B7R</div></div>`;
}

function storeAction(item, owned, equipped, balance) {
  if (equipped) return `<button class="store-buy unequip" data-act="unequip">إلغاء التجهيز</button>`;
  if (owned) return `<button class="store-buy equip" data-act="equip">تجهيز</button>`;
  const short = Number(balance) < item.price;
  return `<button class="store-buy buy${short ? ' short' : ''}" data-act="buy">${short ? 'ناقصك ' + (item.price - balance).toLocaleString('en-US') : 'شراء'}</button>`;
}

function renderStoreScreen() {
  updatePointsUI();
  const balance = Number(state.me.points || 0);
  const nameItems = STORE_ITEMS.filter(i => i.type === 'name');
  const frameItems = STORE_ITEMS.filter(i => i.type === 'frame');
  const isOwned = (id) => state.ownedItems.includes(id);
  const isEquipped = (item) => (item.type === 'name' ? state.me.name_color === item.id : state.me.avatar_frame === item.id);

  /* ---- spotlight: the most expensive thing in the shop ---- */
  const spotlight = STORE_ITEMS.slice().sort((a, b) => b.price - a.price)[0];
  const spotOwned = spotlight ? isOwned(spotlight.id) : false;
  const spotEquipped = spotlight ? isEquipped(spotlight) : false;
  const spotTier = spotlight ? storeTier(spotlight.price) : 'common';
  const spotEl = $('#storeSpotlight');
  if (spotEl && spotlight) {
    spotEl.className = 'store-spot ' + STORE_TIERS[spotTier].cls + (spotEquipped ? ' is-equipped' : '');
    spotEl.innerHTML = `
      <div class="spot-glow"></div>
      <div class="spot-sheen"></div>
      <div class="spot-body">
        <div class="spot-copy">
          <div class="spot-kicker">${spotTier === 'legendary' ? 'الأكثر طلباً' : 'مميّز'} · ${STORE_TIERS[spotTier].label}</div>
          <div class="spot-name">${escapeHTML(spotlight.name)}</div>
          <div class="spot-price">
            <span class="spot-num">${spotOwned ? '✓' : spotlight.price.toLocaleString('en-US')}</span>
            <span class="spot-unit">${spotOwned ? 'تملكها' : 'نقطة'}</span>
          </div>
        </div>
        <div class="spot-art">${storePreview(spotlight, true)}</div>
      </div>
      <div class="spot-foot">
        ${spotEquipped
          ? '<span class="spot-state">مُجهّز على حسابك</span>'
          : `<button class="store-buy ${spotOwned ? 'equip' : 'buy'} spot-buy" data-id="${spotlight.id}" data-act="${spotOwned ? 'equip' : 'buy'}">${spotOwned ? 'تجهيز' : 'شراء الآن'}</button>`}
        <span class="spot-hint">${spotOwned ? 'القطع المملوكة تفضل معاك' : 'بتتفتح على حسابك للأبد'}</span>
      </div>`;
    const spotBtn = spotEl.querySelector('.spot-buy');
    if (spotBtn) spotBtn.addEventListener('click', () => handleStoreClick(spotlight.id));
  }

  const renderItem = (item) => {
    const owned = isOwned(item.id);
    const equipped = isEquipped(item);
    const tier = storeTier(item.price);
    const affordable = owned || balance >= item.price;
    const tag = equipped ? '<span class="store-tag tag-equipped">مُجهّز</span>'
      : (owned ? '<span class="store-tag tag-owned">مُملوك</span>' : '');
    return `
      <div class="store-item ${owned ? 'owned' : ''} ${equipped ? 'equipped' : ''} ${affordable ? '' : 'cant-afford'}"
           data-id="${item.id}" data-tier="${tier}">
        <div class="item-top">
          <span class="store-rarity ${STORE_TIERS[tier].cls}">${STORE_TIERS[tier].label}</span>
          ${tag}
        </div>
        <div class="item-art">${storePreview(item, false)}</div>
        <div class="store-name">${escapeHTML(item.name)}</div>
        <div class="store-price">
          ${owned
            ? '<span class="price-owned">✓</span>'
            : `<span class="price-num">${item.price.toLocaleString('en-US')}</span><span class="price-unit">نقطة</span>`}
        </div>
        ${storeAction(item, owned, equipped, balance)}
      </div>`;
  };

  const section = (title, items) => `
    <div class="store-section-header">
      <h3>${title}</h3>
      <span class="store-section-badge">${items.length} قطع</span>
    </div>`;

  const namesGrid = $('#storeNamesGrid');
  const framesGrid = $('#storeFramesGrid');
  const namesHead = $('#storeNamesHead');
  const framesHead = $('#storeFramesHead');
  if (namesHead) namesHead.innerHTML = section('ألوان الأسماء', nameItems);
  if (framesHead) framesHead.innerHTML = section('إطارات الصور', frameItems);
  if (namesGrid) namesGrid.innerHTML = nameItems.map(renderItem).join('');
  if (framesGrid) framesGrid.innerHTML = frameItems.map(renderItem).join('');

  $$('#storeNamesGrid .store-item, #storeFramesGrid .store-item').forEach(el => {
    el.addEventListener('click', () => {
      el.classList.add('tapped');
      setTimeout(() => el.classList.remove('tapped'), 620);
      handleStoreClick(el.dataset.id);
    });
  });
}

async function handleStoreClick(itemId) {
  const item = getItemById(itemId);
  if (!item) return;
  const isOwned = state.ownedItems.includes(item.id);
  const isEquipped = (item.type === 'name' && state.me.name_color === item.id) ||
                     (item.type === 'frame' && state.me.avatar_frame === item.id);
  if (isEquipped) return unequipItem(item);
  if (isOwned) return equipItem(item);
  return buyItem(item);
}

async function buyItem(item) {
  if (state.me.points < item.price) {
    toast('رصيدك مش كفاية!', 'bad');
    return;
  }
  try {
    const data = await api('/api/store/buy', {
      method: 'POST',
      body: JSON.stringify({ itemId: item.id, itemType: item.type, price: item.price })
    });
    state.me.points = data.new_points;
    state.ownedItems = data.owned_items;
    if (item.type === 'name') state.me.name_color = item.id;
    else state.me.avatar_frame = item.id;
    saveMe();
    updatePointsUI();
    renderStoreScreen();
    toast('تم شراء "' + item.name + '" وتجهيزه 🎉', 'ok');
  } catch (e) {
    toast(e.message, 'bad');
  }
}

async function equipItem(item) {
  try {
    await api('/api/store/equip', {
      method: 'POST',
      body: JSON.stringify({ itemId: item.id, itemType: item.type })
    });
    if (item.type === 'name') state.me.name_color = item.id;
    else state.me.avatar_frame = item.id;
    saveMe();
    renderStoreScreen();
    toast('تم تجهيز "' + item.name + '" ✓', 'ok');
  } catch (e) {
    toast(e.message, 'bad');
  }
}

async function unequipItem(item) {
  try {
    await api('/api/store/equip', {
      method: 'POST',
      body: JSON.stringify({ itemId: '', itemType: item.type })
    });
    if (item.type === 'name') state.me.name_color = '';
    else state.me.avatar_frame = '';
    saveMe();
    renderStoreScreen();
    toast('تم إلغاء تجهيز "' + item.name + '"', 'ok');
  } catch (e) {
    toast(e.message, 'bad');
  }
}

async function openTicketsScreen() {
  switchTabDirect('tickets');
  const container = $('#ticketsContent');
  if (container) container.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-3);">جاري التحميل...</div>';
  
  try {
    const data = await api('/api/support/ticket');
    if (!data.tickets || data.tickets.length === 0) {
      if (container) {
        container.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">🎫</div>
            <div class="empty-title">لا يوجد تذاكر</div>
            <div class="empty-desc">لما تبلغ عن مشكلة أو تبعت اقتراح، هتظهر هنا</div>
          </div>
        `;
      }
      return;
    }
    
    if (container) {
      container.innerHTML = data.tickets.map(t => {
        const statusCls = t.status === 'replied' ? 'status-replied' : 'status-pending';
        const statusText = t.status === 'replied' ? '✅ تم الرد' : '⏳ معلقة';
        const typeLabel = { report: '🚨 بلاغ', suggestion: '💡 اقتراح', message: '💬 رسالة' }[t.type] || '🎫';
        return `
          <div class="ticket-card">
            <div class="ticket-header">
              <span class="ticket-id">#${escapeHTML(t.id)}</span>
              <span class="ticket-status ${statusCls}">${statusText}</span>
            </div>
            <div style="font-size:11px;color:var(--text-3);margin-bottom:6px;">${typeLabel}</div>
            <div class="ticket-content">${escapeHTML(t.content)}</div>
            ${t.reply ? `<div class="ticket-reply"><strong style="color:var(--ok);">رد المطور:</strong><br>${escapeHTML(t.reply)}</div>` : ''}
            <div class="ticket-date" style="margin-top:8px;">📅 ${formatDate(t.created_at)}</div>
          </div>
        `;
      }).join('');
    }
  } catch (e) {
    if (container) container.innerHTML = `<div style="padding:40px;text-align:center;color:var(--danger);">${escapeHTML(e.message)}</div>`;
  }
}

function openEditProfile() {
  const nameEl = $('#editName');
  const bioEl = $('#editBio');
  const avatarEl = $('#editAvatar');
  if (nameEl) nameEl.value = state.me.display_name || state.me.username;
  if (bioEl) bioEl.value = state.me.bio || '';
  if (avatarEl) avatarEl.value = state.me.picture || '';
  switchTabDirect('edit-profile');
}

async function saveProfile() {
  const nameEl = $('#editName');
  const bioEl = $('#editBio');
  const avatarEl = $('#editAvatar');
  if (!nameEl || !bioEl || !avatarEl) return;
  
  const name = nameEl.value.trim();
  const bio = bioEl.value.trim();
  const avatar = avatarEl.value.trim();
  if (!name) { toast('الاسم مطلوب', 'bad'); return; }
  
  const btn = $('#saveProfileBtn');
  if (btn) btn.disabled = true;
  
  try {
    await api('/api/users/me', {
      method: 'POST',
      body: JSON.stringify({ display_name: name, bio: bio, picture: avatar })
    });
    state.me.display_name = name;
    state.me.bio = bio;
    state.me.picture = avatar;
    saveMe();
    toast('تم حفظ التغييرات', 'ok');
    switchTab('profile');
  } catch (e) {
    toast(e.message, 'bad');
  } finally {
    if (btn) btn.disabled = false;
  }
}

const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);

/* ---------------------------------------------------------------- emoji */

const EMOJI = ['😀','😂','🙂','😍','🥰','😎','🤔','😅','😢','😡','🥳','🤝','👍','👎','👏','🙏',
  '❤️','🔥','✨','🎉','💯','✅','❌','⚡','💡','🚀','📌','📢','🎫','🛠️','📱','💻',
  '☕','🍵','🌙','☀️','⭐','💬','📎','🔗','⏰','📅','🎯','🏆','🧠','👀','🙌','💪',
  '🤲','🫡','😴','🤯','😬','🫶','🌹','🎨','🎵','📚','✍️','🕌','🌿','💧','🧭','🕊️'];

function emojiCounts() {
  try { return JSON.parse(localStorage.getItem('majlis_emoji_counts') || '{}'); } catch (e) { return {}; }
}
function bumpEmoji(e) {
  const c = emojiCounts();
  c[e] = (c[e] || 0) + 1;
  try { localStorage.setItem('majlis_emoji_counts', JSON.stringify(c)); } catch (err) {}
}
function orderedEmoji() {
  const c = emojiCounts();
  return EMOJI.slice().sort((a, b) => (c[b] || 0) - (c[a] || 0));
}

function closeEmojiPicker() {
  const p = document.getElementById('emojiPicker');
  if (p) p.remove();
}

function toggleEmojiPicker() {
  if (document.getElementById('emojiPicker')) { closeEmojiPicker(); return; }
  const composer = document.getElementById('composer');
  const input = document.getElementById('messageInput');
  if (!composer || !input) return;

  const counts = emojiCounts();
  const used = orderedEmoji().filter(e => counts[e]);
  const rest = orderedEmoji().filter(e => !counts[e]);

  const picker = document.createElement('div');
  picker.className = 'emoji-picker';
  picker.id = 'emojiPicker';

  const add = (list, label) => {
    if (!list.length) return;
    if (label) {
      const l = document.createElement('div');
      l.className = 'ep-label';
      l.textContent = label;
      picker.appendChild(l);
    }
    list.forEach(e => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = e;
      b.addEventListener('click', () => insertEmoji(e));
      picker.appendChild(b);
    });
  };

  add(used, 'الأكثر استخداماً');
  add(rest, used.length ? 'الكل' : '');

  composer.appendChild(picker);
}

function insertEmoji(e) {
  const input = document.getElementById('messageInput');
  if (!input) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, start) + e + input.value.slice(end);
  const pos = start + e.length;
  input.setSelectionRange(pos, pos);
  input.focus();
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  bumpEmoji(e);
  closeEmojiPicker();
}

function matchCanned(text) {
  const norm = (x) => String(x || '').toLowerCase()
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const words = norm(text).split(/\s+/).filter(w => w.length > 2);
  if (!words.length) return null;
  let best = null, bestScore = 0;
  botCanned().forEach(item => {
    const q = norm(item.q);
    const score = words.filter(w => q.indexOf(w) >= 0).length;
    if (score > bestScore) { bestScore = score; best = item; }
  });
  return bestScore >= 1 ? best : null;
}

async function loadNotifications() {
  try {
    const d = await api('/api/notifications');
    const list = (d.notifications || []).filter(n => !n.read);
    if (list.length) {
      api('/api/notifications', { method: 'POST', body: JSON.stringify({ ids: list.map(n => n.id) }) }).catch(() => {});
    }
  } catch (e) {}
}

function bindGlobalEvents() {
  const sendBtn = $('#sendBtn');
  if (sendBtn) sendBtn.addEventListener('click', sendMessage);

  const emojiBtn = $('#emojiBtn');
  if (emojiBtn) emojiBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleEmojiPicker(); });

  document.addEventListener('click', (e) => {
    const picker = document.getElementById('emojiPicker');
    if (!picker) return;
    if (picker.contains(e.target) || e.target.closest('#emojiBtn')) return;
    closeEmojiPicker();
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeEmojiPicker(); });
  
  const inputEl = $('#messageInput');
  if (inputEl) {
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });
    inputEl.addEventListener('input', () => {
      handleLocalTyping();
      inputEl.style.height = 'auto';
      inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
    });
    inputEl.addEventListener('blur', () => { stopLocalTyping(); });
  }
  
  const cancelReplyBtn = $('#cancelReply');
  if (cancelReplyBtn) cancelReplyBtn.addEventListener('click', cancelReply);
  
  const searchInput = $('#globalSearch');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      clearTimeout(state.searchTimeout);
      state.searchTimeout = setTimeout(() => performSearch(e.target.value), 400);
    });
  }
  
  const saveBtn = $('#saveProfileBtn');
  if (saveBtn) saveBtn.addEventListener('click', saveProfile);
  
  $$('[data-theme-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme');
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('majlis_theme', next);
    });
  });
  
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    ['roomMenu', 'createSheet', 'roomSettings', 'membersSheet'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
  });

  document.addEventListener('click', (e) => {
    if (e.target && e.target.classList && e.target.classList.contains('create-sheet')) e.target.remove();
  });

  document.addEventListener('click', (e) => {
    const sr = $('#searchResults');
    const si = $('#globalSearch');
    if (!sr || !si) return;
    if (!e.target.closest('.search-wrap') && !e.target.closest('#globalSearch')) {
      if (!sr.classList.contains('hidden')) {
        sr.classList.add('hidden');
        si.value = '';
      }
    }
  });
  
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (state.activeChat === 'general') loadMessages();
      loadUnread();
    }
  });
}

function init() {
  bindGlobalEvents();
  switchTab('chats');
  initAbly();
  loadBotConfig();
  loadNotifications();
  loadRooms();
  loadDms();
  loadUnread();
  setInterval(loadUnread, 25000);
}

document.addEventListener('DOMContentLoaded', init);

window.switchTab = switchTab;
window.openChat = openChat;
window.setReply = setReply;
window.viewUserProfile = viewUserProfile;
window.handleBotButton = handleBotButton;
window.openEditProfile = openEditProfile;
window.openTicketsScreen = openTicketsScreen;
