const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const token = localStorage.getItem('majlis_token');
if (!token) { window.location.replace('/'); throw new Error('No token'); }

let me = JSON.parse(localStorage.getItem('majlis_user') || '{}');
if (!me.id) { localStorage.clear(); window.location.replace('/'); throw new Error('No user'); }

let lastTimestamp = 0;
let messageMap = new Map();
let replyTarget = null;
let chatOpen = true;
let ablyClient = null;
let chatChannel = null;
let settingsChannel = null;
let userChannel = null;
let ablyConnected = false;
let typingUsers = new Map();
let myTypingActive = false;
let myTypingTimer = null;
let activeScreen = 'chats';

const api = (path, opts = {}) => fetch(path, {
  ...opts,
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(opts.headers || {}) }
}).then(async (r) => {
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { localStorage.clear(); window.location.replace('/'); throw new Error('Session expired'); }
  if (!r.ok || !data.ok) throw new Error(data.error || 'Error');
  return data;
});

function escapeHTML(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

const toastEl = $('#toast');
function toast(msg, type = 'ok') {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  setTimeout(() => toastEl.classList.remove('show'), 2500);
}

function switchTab(tab) {
  activeScreen = tab;
  $$('.screen').forEach(s => s.classList.remove('active'));
  const screen = $('#screen-' + tab);
  if (screen) screen.classList.add('active');
  
  $$('.tab-btn').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  $('#bottomNav').style.display = 'flex';
  
  if (tab === 'profile') renderProfile();
  if (tab === 'store') updatePointsUI();
  if (tab === 'chats') updateChatBadge();
}

function openChat(id) {
  activeScreen = 'chat';
  $('#bottomNav').style.display = 'none';
  $$('.screen').forEach(s => s.classList.remove('active'));
  $('#screen-chat').classList.add('active');
  
  const title = id === 'general' ? 'الشات العام' : 'محادثة';
  const icon = id === 'general' ? '<div class="item-avatar group" style="width:36px;height:36px;font-size:16px;">#</div>' : '';
  
  $('#chatTopBar').innerHTML = `
    <button class="icon-btn" onclick="switchTab('chats')"><svg viewBox="0 0 24 24"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button>
    ${icon}
    <div style="flex:1;">
      <div class="header-name">${title}</div>
      <div class="header-sub"><span class="dot-online"></span> متصل الآن</div>
    </div>
  `;
  
  $('#messages').innerHTML = '';
  messageMap.clear();
  pollMessages();
}

function openChatList() {
  switchTab('chats');
}

function openBot() {
  switchTab('bot');
}

function botAction(action) {
  if (action === 'report') {
    toast('تم فتح شات البوت للمساعدة', 'ok');
    openChat('general');
  } else if (action === 'suggest') {
    toast('تم فتح شات البوت للاقتراح', 'ok');
    openChat('general');
  }
}

function renderMessage(m) {
  if (messageMap.has(m.id)) return;
  const isOwn = m.user_id === me.id;
  const el = document.createElement('div');
  el.className = 'msg ' + (isOwn ? 'own' : 'other');
  el.dataset.id = m.id;
  
  const avatarUrl = m.picture || 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + m.username;
  const msgAvatar = isOwn ? '' : `<div class="msg-avatar"><img src="${avatarUrl}"></div>`;
  const author = isOwn ? '' : `<div class="msg-author">${escapeHTML(m.display_name || m.username)}</div>`;
  
  let replyHTML = '';
  if (m.reply_to && messageMap.has(m.reply_to)) {
    const p = messageMap.get(m.reply_to);
    replyHTML = `<div class="msg-reply-preview"><span class="rp-name">${escapeHTML(p.display_name || p.username)}</span><span class="rp-text">${escapeHTML(p.content || '')}</span></div>`;
  }

  el.innerHTML = `
    ${msgAvatar}
    <div class="msg-body">
      ${author}
      <div class="msg-bubble" onclick="setReply('${m.id}')">
        ${replyHTML}
        ${escapeHTML(m.content)}
      </div>
      <div class="msg-time">${new Date(m.created_at).toLocaleTimeString('ar-EG', {hour:'2-digit', minute:'2-digit'})}</div>
    </div>
  `;
  
  $('#messages').appendChild(el);
  messageMap.set(m.id, m);
  $('#messages').scrollTop = $('#messages').scrollHeight;
}

function setReply(id) {
  const m = messageMap.get(id);
  if (!m) return;
  replyTarget = m;
  $('#replyName').textContent = m.display_name || m.username;
  $('#replyText').textContent = m.content;
  $('#replyBar').classList.remove('hidden');
  $('#messageInput').focus();
}

function cancelReply() {
  replyTarget = null;
  $('#replyBar').classList.add('hidden');
}

async function pollMessages() {
  if (activeScreen !== 'chat') return;
  try {
    const data = await api('/api/messages?limit=50');
    chatOpen = data.chat_open;
    $('#chatClosedBanner').classList.toggle('hidden', chatOpen);
    
    if (!data.messages.length) return;
    $('#messages').innerHTML = '';
    messageMap.clear();
    data.messages.forEach(renderMessage);
    if (data.messages.length > 0) lastTimestamp = data.messages[data.messages.length - 1].created_at;
  } catch (e) {}
}

async function sendMessage() {
  const content = $('#messageInput').value.trim();
  if (!content) return;
  $('#sendBtn').disabled = true;
  
  try {
    const body = { content };
    if (replyTarget) body.reply_to = replyTarget.id;
    
    const data = await api('/api/messages', { method: 'POST', body: JSON.stringify(body) });
    
    $('#messageInput').value = '';
    $('#messageInput').style.height = 'auto';
    cancelReply();
    renderMessage(data.message);
    
    if (data.new_points !== undefined) {
      me.points = data.new_points;
      localStorage.setItem('majlis_user', JSON.stringify(me));
      updatePointsUI();
    }
    
    if (chatChannel && ablyConnected) {
      chatChannel.publish('new-message', data.message).catch(() => {});
    }
  } catch (e) {
    toast(e.message, 'bad');
  }
  
  $('#sendBtn').disabled = false;
}

function updatePointsUI() {
  const points = Number(me.points || 0).toLocaleString();
  if ($('#storeBalance')) $('#storeBalance').textContent = points;
  if ($('#myPoints')) $('#myPoints').textContent = points;
}

function updateChatBadge() {
  const badge = $('#chatsTabBadge');
  if (badge) badge.style.display = 'none';
}

function renderProfile() {
  const avatar = me.picture || 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + me.username;
  if ($('#myAvatarImg')) $('#myAvatarImg').src = avatar;
  if ($('#myName')) $('#myName').textContent = me.display_name || me.username;
  if ($('#myNameShine')) $('#myNameShine').textContent = me.display_name || me.username;
  if ($('#myUsername')) $('#myUsername').textContent = '@' + me.username;
  if ($('#myBio')) $('#myBio').textContent = me.bio || 'لا يوجد بايو بعد.';
  
  const roleText = me.role === 'owner' ? 'Owner' : me.role === 'admin' ? 'Admin' : 'Member';
  if ($('#myRole')) $('#myRole').textContent = roleText;
  
  updatePointsUI();
  
  if (me.isAdmin || me.role === 'admin' || me.role === 'owner') {
    if ($('#adminPanelBtn')) $('#adminPanelBtn').classList.remove('hidden');
  }
}

function openEditProfile() {
  $('#editName').value = me.display_name || me.username;
  $('#editBio').value = me.bio || '';
  $('#editAvatar').value = me.picture || '';
  switchTab('edit-profile');
}

async function saveProfile() {
  const name = $('#editName').value.trim();
  const bio = $('#editBio').value.trim();
  const picture = $('#editAvatar').value.trim();
  
  if (!name) { toast('الاسم مطلوب', 'bad'); return; }
  
  $('#saveProfileBtn').disabled = true;
  try {
    await api('/api/users/me', { method: 'POST', body: JSON.stringify({ display_name: name, bio, picture }) });
    me.display_name = name;
    me.bio = bio;
    me.picture = picture;
    localStorage.setItem('majlis_user', JSON.stringify(me));
    toast('تم حفظ التغييرات', 'ok');
    renderProfile();
    switchTab('profile');
  } catch (e) {
    toast(e.message, 'bad');
  }
  $('#saveProfileBtn').disabled = false;
}

async function handleSearch(query) {
  const resultsEl = $('#searchResults');
  if (!query.trim()) { resultsEl.classList.add('hidden'); return; }
  
  try {
    const data = await api('/api/users?q=' + encodeURIComponent(query));
    resultsEl.classList.remove('hidden');
    
    if (!data.users.length) {
      resultsEl.innerHTML = '<div style="padding:10px;text-align:center;font-size:12px;color:var(--text-3);">لا يوجد نتائج</div>';
      return;
    }
    
    resultsEl.innerHTML = data.users.map(u => `
      <div class="search-result-item" onclick="toast('بروفايل @${u.username} قريباً!', 'ok')">
        <div class="msg-avatar" style="width:36px;height:36px;"><img src="${u.picture || 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + u.username}"></div>
        <div>
          <div style="font-size:13px;font-weight:700;">${escapeHTML(u.display_name || u.username)}</div>
          <div style="font-size:11px;color:var(--text-3);">@${u.username}</div>
        </div>
      </div>
    `).join('');
  } catch (e) {}
}

function buyItem(name, price) {
  if (me.points < price) { toast('رصيدك مش كفاية!', 'bad'); return; }
  me.points -= price;
  localStorage.setItem('majlis_user', JSON.stringify(me));
  updatePointsUI();
  toast('تم شراء ' + name + ' بنجاح!', 'ok');
}

function renderTyping() {
  const names = Array.from(typingUsers.values()).filter(v => typeof v === 'string');
  if (!names.length) { $('#typingBar').classList.add('hidden'); return; }
  $('#typingContent').innerHTML = `<span>${names.join('، ')} يكتب</span><span class="typing-dots"><span></span><span></span><span></span></span>`;
  $('#typingBar').classList.remove('hidden');
}

function handleLocalTyping() {
  if (!chatChannel || !ablyConnected) return;
  const hasText = $('#messageInput').value.trim().length > 0;
  
  if (!hasText && myTypingActive) {
    myTypingActive = false;
    chatChannel.publish('typing-stop', { user_id: me.id }).catch(() => {});
    clearTimeout(myTypingTimer);
  } else if (hasText && !myTypingActive) {
    myTypingActive = true;
    chatChannel.publish('typing-start', { user_id: me.id, display_name: me.display_name }).catch(() => {});
    myTypingTimer = setTimeout(() => {
      myTypingActive = false;
      chatChannel.publish('typing-stop', { user_id: me.id }).catch(() => {});
    }, 4000);
  }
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
      const m = msg.data;
      if (!messageMap.has(m.id)) {
        const isAtBottom = $('#messages').scrollHeight - $('#messages').scrollTop - $('#messages').clientHeight < 100;
        renderMessage(m);
        if (isAtBottom) $('#messages').scrollTop = $('#messages').scrollHeight;
      }
    });
    
    chatChannel.subscribe('typing-start', (msg) => {
      if (msg.data.user_id === me.id) return;
      typingUsers.set(msg.data.user_id, msg.data.display_name);
      renderTyping();
      clearTimeout(typingUsers.get(msg.data.user_id + '_timer'));
      typingUsers.set(msg.data.user_id + '_timer', setTimeout(() => {
        typingUsers.delete(msg.data.user_id);
        renderTyping();
      }, 5000));
    });
    
    chatChannel.subscribe('typing-stop', (msg) => {
      typingUsers.delete(msg.data.user_id);
      renderTyping();
    });

    settingsChannel = ablyClient.channels.get('majlis-settings');
    settingsChannel.subscribe('chat-toggle', (msg) => {
      chatOpen = msg.data.chatOpen;
      $('#chatClosedBanner').classList.toggle('hidden', chatOpen);
    });

    userChannel = ablyClient.channels.get('user-' + me.id);
    userChannel.subscribe('account-update', (msg) => {
      const ev = msg.data;
      if (ev.type === 'banned') { toast('تم حظرك!', 'bad'); setTimeout(() => window.location.reload(), 1500); }
      if (ev.type === 'muted') { me.muted = ev.value; localStorage.setItem('majlis_user', JSON.stringify(me)); }
      if (ev.type === 'role') { me.isAdmin = ev.value === 'admin' || ev.value === 'owner'; me.role = ev.value; localStorage.setItem('majlis_user', JSON.stringify(me)); renderProfile(); }
    });

    ablyConnected = true;
  } catch (e) {}
}

const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);
$$('[data-theme-toggle]').forEach(btn => {
  btn.onclick = () => {
    const n = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', n);
    localStorage.setItem('majlis_theme', n);
  };
});

setInterval(() => {
  if (activeScreen === 'profile') {
    const s1 = $('.star-1');
    const s2 = $('.star-2');
    if (s1 && s2) {
      s1.classList.add('show');
      s2.classList.remove('show');
      setTimeout(() => {
        s1.classList.remove('show');
        s2.classList.add('show');
      }, 1500);
    }
  }
}, 3000);

$('#sendBtn').onclick = sendMessage;
$('#messageInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } };
$('#messageInput').oninput = () => {
  handleLocalTyping();
  $('#messageInput').style.height = 'auto';
  $('#messageInput').style.height = Math.min($('#messageInput').scrollHeight, 120) + 'px';
};
$('#globalSearch').oninput = (e) => handleSearch(e.target.value);
$('#logoutBtn').onclick = () => { localStorage.clear(); window.location.replace('/'); };
$('#cancelReply').onclick = cancelReply;
$('#saveProfileBtn').onclick = saveProfile;

renderProfile();
updatePointsUI();
switchTab('chats');
initAbly();
setInterval(pollMessages, 15000);
