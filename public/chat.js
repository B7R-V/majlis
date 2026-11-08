const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const token = localStorage.getItem('majlis_token');
if (!token) { window.location.replace('/'); throw new Error('No token'); }

let ownedParsed = [];
try {
  const raw = JSON.parse(localStorage.getItem('majlis_user') || '{}');
  if (raw.owned_items) ownedParsed = JSON.parse(raw.owned_items || '[]');
} catch (e) { ownedParsed = []; }

const state = {
  me: JSON.parse(localStorage.getItem('majlis_user') || '{}'),
  ownedItems: ownedParsed,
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
  searchTimer: null,
  starInterval: null,
  viewedUserId: null
};

if (!state.me.id) { localStorage.clear(); window.location.replace('/'); throw new Error('No user'); }

const STORE_ITEMS = [
  { id: 'nc-cyan', type: 'name', name: 'نيون سماوي', price: 1000, cls: 'fx-cyan' },
  { id: 'nc-gold', type: 'name', name: 'توهج ذهبي', price: 1500, cls: 'fx-gold' },
  { id: 'nc-fire', type: 'name', name: 'توهج ناري', price: 1200, cls: 'fx-fire' },
  { id: 'nc-purple', type: 'name', name: 'توهج بنفسجي', price: 1800, cls: 'fx-purple' },
  { id: 'nc-aurora', type: 'name', name: 'شفق قطبي', price: 2500, cls: 'fx-aurora' },
  { id: 'fr-cyan', type: 'frame', name: 'برواز نيون', price: 800, cls: 'frame-cyan' },
  { id: 'fr-gold', type: 'frame', name: 'برواز ذهبي', price: 1000, cls: 'frame-gold' }
];

const api = (path, opts = {}) => fetch(path, {
  ...opts,
  headers: {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + token,
    ...(opts.headers || {})
  }
}).then(async (r) => {
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { localStorage.clear(); window.location.replace('/'); throw new Error('Session expired'); }
  if (!r.ok || !data.ok) throw new Error(data.error || 'API Error');
  return data;
});

function escapeHTML(str) {
  if (!str) return '';
  return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function formatDate(ts) {
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function daysSince(ts) {
  return Math.max(1, Math.floor((Date.now() - ts) / 86400000));
}

function getItemById(id) {
  return STORE_ITEMS.find(i => i.id === id);
}

function getUserAvatar(user) {
  if (!user) return 'https://api.dicebear.com/7.x/avataaars/svg?seed=user';
  if (user.picture) return user.picture;
  return 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + (user.username || 'user');
}

function saveMe() {
  localStorage.setItem('majlis_user', JSON.stringify(state.me));
}

const toastEl = $('#toast');
let toastTimer;
function toast(msg, type = 'ok') {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
}

function updatePointsUI() {
  const pts = Number(state.me.points || 0).toLocaleString();
  if ($('#storeBalance')) $('#storeBalance').textContent = pts;
  const mp = $('#myPoints');
  if (mp) mp.textContent = pts;
}

function updateAvatarWithColor(el, user) {
  if (!el) return;
  const avatar = getUserAvatar(user);
  const frame = user.avatar_frame ? getItemById(user.avatar_frame) : null;
  if (frame && frame.cls && frame.type === 'frame') {
    el.className = 'avatar-img ' + frame.cls;
  } else {
    el.className = 'avatar-img';
  }
  el.src = avatar;
}

function getStarHTML(role) {
  return '';
}

function getRoleLabel(role) {
  return { owner: 'Owner', admin: 'Admin', user: 'Member' }[role] || 'Member';
}

function switchTab(tab) {
  if (state.pollInterval) { clearInterval(state.pollInterval); state.pollInterval = null; }
  stopStars();
  
  state.activeScreen = tab;
  $$('.screen').forEach(s => s.classList.remove('active'));
  const target = $('#screen-' + tab);
  if (target) target.classList.add('active');
  $$('.tab-btn').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  
  const nav = $('#bottomNav');
  if (nav) nav.style.display = 'flex';
  
  if (tab === 'profile') {
    renderProfileScreen();
  } else if (tab === 'store') {
    renderStoreScreen();
  }
}

function openChat(type) {
  state.activeScreen = 'chat';
  state.activeChat = type;
  state.messages.clear();
  state.lastTimestamp = 0;
  state.replyTarget = null;
  state.botFlow = null;
  
  $$('.screen').forEach(s => s.classList.remove('active'));
  $('#screen-chat').classList.add('active');
  $('#bottomNav').style.display = 'none';
  
  const isBot = type === 'bot';
  const iconHTML = isBot
    ? '<div class="item-avatar bot" style="width:36px;height:36px;font-size:20px;">🤖</div>'
    : '<div class="item-avatar group" style="width:36px;height:36px;font-size:16px;">#</div>';
  
  $('#chatTopBar').innerHTML = `
    <button class="icon-btn" onclick="switchTab('chats')">
      <svg viewBox="0 0 24 24"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
    </button>
    ${iconHTML}
    <div class="header-text">
      <div class="header-name">${isBot ? 'Support Bot' : 'الشات العام'}</div>
      <div class="header-sub"><span class="dot-online"></span> ${isBot ? 'متاح دائماً' : 'متصل الآن'}</div>
    </div>
  `;
  
  $('#messages').innerHTML = '';
  $('#messageInput').value = '';
  $('#replyBar').classList.add('hidden');
  $('#chatClosedBanner').classList.add('hidden');
  $('#typingBar').classList.add('hidden');
  
  if (isBot) {
    initBotChat();
  } else {
    loadMessages();
    if (state.pollInterval) clearInterval(state.pollInterval);
    state.pollInterval = setInterval(loadMessages, 15000);
  }
}

function renderMessage(m, isBotMsg = false) {
  if (state.messages.has(m.id)) return;
  
  const isOwn = !isBotMsg && m.user_id === state.me.id;
  const el = document.createElement('div');
  el.className = 'msg ' + (isOwn ? 'own' : 'other');
  el.dataset.id = m.id;
  
  let avatarHTML = '';
  let authorHTML = '';
  
  if (!isOwn) {
    const avatarSrc = isBotMsg
      ? 'https://api.dicebear.com/7.x/bottts/svg?seed=support'
      : getUserAvatar(m);
    const frameCls = !isBotMsg && m.avatar_frame ? (getItemById(m.avatar_frame)?.cls || '') : '';
    avatarHTML = `<div class="msg-avatar ${frameCls}"><img src="${escapeHTML(avatarSrc)}" alt=""></div>`;
    
    if (!isBotMsg) {
      const nameColorCls = m.name_color ? (getItemById(m.name_color)?.cls || '') : '';
      authorHTML = `<div class="msg-author ${nameColorCls}" onclick="viewUserProfile('${m.user_id}')">${escapeHTML(m.display_name || m.username)}</div>`;
    } else {
      authorHTML = '<div class="msg-author" style="color:var(--ok)">Support Bot</div>';
    }
  }
  
  let replyHTML = '';
  if (m.reply_to && state.messages.has(m.reply_to)) {
    const p = state.messages.get(m.reply_to);
    replyHTML = `
      <div class="msg-reply-preview" onclick="scrollToMsg('${p.id}')">
        <span class="rp-name">${escapeHTML(p.display_name || p.username || 'Bot')}</span>
        <span class="rp-text">${escapeHTML(p.content || '')}</span>
      </div>
    `;
  }
  
  let buttonsHTML = '';
  if (m.buttons && m.buttons.length > 0) {
    buttonsHTML = '<div class="bot-inline-buttons" style="display:flex;flex-direction:column;gap:6px;margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">';
    buttonsHTML += m.buttons.map(b =>
      `<button class="bot-action-btn" onclick="handleBotButton('${b.action}', '${m.id}')" style="margin:0;">
        <div class="bot-action-icon">${b.icon}</div>
        <div class="bot-action-title">${b.text}</div>
      </button>`
    ).join('');
    buttonsHTML += '</div>';
  }

  const contentHTML = escapeHTML(m.content).replace(/\n/g, '<br>');
  const clickAttr = (!isBotMsg) ? `onclick="setReply('${m.id}')"` : '';
  
  el.innerHTML = `
    ${avatarHTML}
    <div class="msg-body">
      ${authorHTML}
      <div class="msg-bubble" ${clickAttr}>
        ${replyHTML}
        ${contentHTML}
        ${buttonsHTML}
      </div>
      <div class="msg-time">${formatTime(m.created_at || Date.now())}</div>
    </div>
  `;
  
  $('#messages').appendChild(el);
  state.messages.set(m.id, m);
  
  setTimeout(() => {
    const box = $('#messages');
    box.scrollTop = box.scrollHeight;
  }, 30);
}

function scrollToMsg(id) {
  const el = document.querySelector(`.msg[data-id="${id}"]`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const bubble = el.querySelector('.msg-bubble');
    if (bubble) {
      bubble.style.transition = 'background 0.3s';
      bubble.style.background = 'var(--accent-glow)';
      setTimeout(() => bubble.style.background = '', 1000);
    }
  }
}

async function loadMessages() {
  if (state.activeScreen !== 'chat' || state.activeChat !== 'general') return;
  
  try {
    const url = state.lastTimestamp > 0
      ? `/api/messages?after=${state.lastTimestamp}`
      : `/api/messages?limit=50`;
    const data = await api(url);
    
    state.chatOpen = data.chat_open;
    $('#chatClosedBanner').classList.toggle('hidden', state.chatOpen);
    
    if (!state.chatOpen) {
      $('#messageInput').disabled = true;
      $('#sendBtn').disabled = true;
    } else {
      if (!state.me.muted) {
        $('#messageInput').disabled = false;
        $('#sendBtn').disabled = false;
      }
    }
    
    if (!data.messages || !data.messages.length) return;
    
    if (state.lastTimestamp === 0) {
      $('#messages').innerHTML = '';
      state.messages.clear();
    }
    
    data.messages.forEach(m => renderMessage(m));
    
    if (data.messages.length > 0) {
      state.lastTimestamp = data.messages[data.messages.length - 1].created_at;
    }
  } catch (e) {
    console.error('Load messages:', e);
  }
}

async function sendMessage() {
  const content = $('#messageInput').value.trim();
  if (!content) return;
  
  if (state.activeChat === 'bot') {
    return handleBotMessage(content);
  }
  
  if (state.me.muted) { toast('أنت مكتوم', 'bad'); return; }
  if (!state.chatOpen) { toast('الشات مغلق', 'bad'); return; }
  
  const btn = $('#sendBtn');
  btn.disabled = true;
  
  try {
    const body = { content };
    if (state.replyTarget) body.reply_to = state.replyTarget.id;
    
    const data = await api('/api/messages', { method: 'POST', body: JSON.stringify(body) });
    
    $('#messageInput').value = '';
    $('#messageInput').style.height = 'auto';
    cancelReply();
    
    renderMessage(data.message);
    
    if (data.new_points !== undefined) {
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
    btn.disabled = false;
  }
}

function setReply(id) {
  if (state.activeChat === 'bot') return;
  const m = state.messages.get(id);
  if (!m) return;
  state.replyTarget = m;
  $('#replyName').textContent = m.display_name || m.username;
  $('#replyText').textContent = m.content;
  $('#replyBar').classList.remove('hidden');
  $('#messageInput').focus();
}

function cancelReply() {
  state.replyTarget = null;
  $('#replyBar').classList.add('hidden');
}

function initBotChat() {
  $('#messages').innerHTML = '';
  
  const welcomeMsg = {
    id: 'bot-welcome-' + Date.now(),
    user_id: 'bot',
    content: 'أهلاً بيك يا ' + (state.me.display_name || state.me.username) + '! 👋\nأنا Support Bot. إزاي أقدر أساعدك النهارده؟',
    created_at: Date.now(),
    buttons: [
      { text: 'إبلاغ عن مشكلة', icon: '🚨', action: 'report' },
      { text: 'اقتراح ميزة', icon: '💡', action: 'suggest' },
      { text: 'أسئلة شائعة', icon: '❓', action: 'faq' }
    ]
  };
  renderMessage(welcomeMsg, true);
}

function handleBotButton(action, msgId) {
  const labels = {
    report: 'أريد الإبلاغ عن مشكلة',
    suggest: 'لدي اقتراح',
    faq: 'أسئلة شائعة',
    faq_points: 'كيف أكسب نقاط؟',
    faq_username: 'إزاي أغير اسمي؟',
    faq_verify: 'إزاي أتوثق؟',
    back: 'رجوع للقائمة'
  };
  
  const fakeMsg = { id: 'u-' + Date.now(), user_id: state.me.id, content: labels[action] || action, created_at: Date.now() };
  renderMessage(fakeMsg, true);
  $('#messageInput').value = '';
  
  setTimeout(() => {
    if (action === 'report') {
      state.botFlow = 'report';
      botReply('تمام! اكتب تفاصيل المشكلة اللي بتواجهك بالظبط 👇\n(هنراجعها ونرد عليك في أقرب وقت)');
    } else if (action === 'suggest') {
      state.botFlow = 'suggest';
      botReply('جميل! اكتب اقتراحك بالتفصيل 👇\n(اقتراحاتك بتساعدنا نطور مجلس)');
    } else if (action === 'faq') {
      botReply('اختار السؤال اللي محتاج مساعدة فيه:', true, [
        { text: 'كيف أكسب نقاط؟', icon: '🪙', action: 'faq_points' },
        { text: 'إزاي أغير اسمي؟', icon: '✏️', action: 'faq_username' },
        { text: 'رجوع', icon: '⬅️', action: 'back' }
      ]);
    } else if (action === 'faq_points') {
      state.botFlow = null;
      botReply('💡 كيف أكسب نقاط؟\n\n• +5 نقاط مع كل رسالة في الشات\n• مكافآت يومية من تسجيل الحضور\n• مكافآت من المطور\n\nرصيدك الحالي: ' + Number(state.me.points).toLocaleString() + ' 🪙');
    } else if (action === 'faq_username') {
      state.botFlow = null;
      botReply('✏️ إزاي أغير اسمي؟\n\n• روح لتاب "حسابي"\n• اضغط "تعديل الملف"\n• غيّر الاسم واضغط "حفظ"');
    } else if (action === 'back') {
      state.botFlow = null;
      initBotChat();
    }
  }, 500);
}

async function handleBotMessage(text) {
  const userMsg = { id: 'u-' + Date.now(), user_id: state.me.id, content: text, created_at: Date.now() };
  renderMessage(userMsg, true);
  $('#messageInput').value = '';
  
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
      setTimeout(() => botReply('حصل خطأ في إرسال التذكرة. جرب تاني.', false, null, 'bad'), 800);
    }
  } else {
    setTimeout(() => {
      botReply('أنا هنا للمساعدة! اختار من الأزرار أو اكتب استفسارك 👆', true, [
        { text: 'إبلاغ عن مشكلة', icon: '🚨', action: 'report' },
        { text: 'اقتراح ميزة', icon: '💡', action: 'suggest' }
      ]);
    }, 1000);
  }
}

function botReply(text, withButtons = false, buttons = null, type = 'normal') {
  const typingId = 'typing-bot-' + Date.now();
  const typingEl = document.createElement('div');
  typingEl.id = typingId;
  typingEl.className = 'msg other';
  typingEl.innerHTML = `
    <div class="msg-avatar"><img src="https://api.dicebear.com/7.x/bottts/svg?seed=support"></div>
    <div class="msg-body">
      <div class="msg-author" style="color:var(--ok)">Support Bot</div>
      <div class="msg-bubble">
        <span class="typing-dots"><span></span><span></span><span></span></span>
      </div>
    </div>
  `;
  $('#messages').appendChild(typingEl);
  $('#messages').scrollTop = $('#messages').scrollHeight;
  
  setTimeout(() => {
    const te = document.getElementById(typingId);
    if (te) te.remove();
    
    const msg = {
      id: 'b-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      user_id: 'bot',
      content: text,
      created_at: Date.now(),
      buttons: withButtons ? buttons : null
    };
    renderMessage(msg, true);
  }, 1200);
}

async function viewUserProfile(userId) {
  if (!userId) return;
  if (userId === state.me.id) {
    return switchTab('profile');
  }
  try {
    const data = await api('/api/users?id=' + encodeURIComponent(userId));
    const u = data.user;
    state.viewedUserId = userId;
    
    let owned = [];
    try { owned = JSON.parse(u.owned_items || '[]'); } catch (e) { owned = []; }
    
    const avatar = getUserAvatar(u);
    const nameCls = u.name_color ? (getItemById(u.name_color)?.cls || '') : '';
    const frameCls = u.avatar_frame ? (getItemById(u.avatar_frame)?.cls || '') : '';
    const days = daysSince(u.created_at);
    
    $('#userProfileContent').innerHTML = `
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
            <div class="stat"><div class="stat-val">${Number(u.points || 0).toLocaleString()}</div><div class="stat-lbl">نقاط</div></div>
            <div class="stat"><div class="stat-val">${days}</div><div class="stat-lbl">يوم</div></div>
            <div class="stat"><div class="stat-val">${owned.length}</div><div class="stat-lbl">مشتريات</div></div>
          </div>
        </div>
      </div>
    `;
    switchTabDirect('user-profile');
  } catch (e) {
    toast(e.message, 'bad');
  }
}

function switchTabDirect(tab) {
  state.activeScreen = tab;
  $$('.screen').forEach(s => s.classList.remove('active'));
  const target = $('#screen-' + tab);
  if (target) target.classList.add('active');
  $('#bottomNav').style.display = 'flex';
  $$('.tab-btn').forEach(t => t.classList.remove('active'));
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
        const box = $('#messages');
        const isAtBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 100;
        renderMessage(msg.data);
        if (isAtBottom) box.scrollTop = box.scrollHeight;
      }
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
        $('#chatClosedBanner').classList.toggle('hidden', state.chatOpen);
        toast(state.chatOpen ? 'تم فتح الشات' : 'تم إغلاق الشات', state.chatOpen ? 'ok' : 'bad');
      }
    });

    state.userChannel = state.ablyClient.channels.get('user-' + state.me.id);
    state.userChannel.subscribe('account-update', (msg) => {
      const ev = msg.data;
      if (ev.type === 'banned') {
        toast('تم حظرك من قبل الإدارة', 'bad');
        setTimeout(() => { localStorage.clear(); window.location.replace('/'); }, 2000);
      }
      if (ev.type === 'muted') {
        state.me.muted = ev.value;
        saveMe();
        toast(ev.value ? 'تم كتمك' : 'تم إلغاء الكتم', ev.value ? 'bad' : 'ok');
        if (state.activeChat === 'general') {
          $('#messageInput').disabled = ev.value;
          $('#sendBtn').disabled = ev.value;
          $('#messageInput').placeholder = ev.value ? 'أنت مكتوم' : 'اكتب رسالة...';
        }
      }
      if (ev.type === 'role') {
        state.me.role = ev.value;
        state.me.isAdmin = ev.value === 'admin' || ev.value === 'owner';
        saveMe();
        toast('تم تحديث صلاحياتك', 'ok');
      }
      if (ev.type === 'points_added') {
        state.me.points = Number(state.me.points || 0) + Number(ev.value || 0);
        saveMe();
        updatePointsUI();
        toast('تمت إضافة ' + ev.value + ' نقطة 🎉', 'ok');
      }
    });

    state.ablyConnected = true;
  } catch (e) {
    console.error('Ably init:', e);
  }
}

function renderTypingIndicator() {
  const names = Array.from(state.typingUsers.values()).filter(v => typeof v === 'string');
  if (!names.length) { $('#typingBar').classList.add('hidden'); return; }
  const text = names.length === 1 ? `${names[0]} يكتب` : `${names.length} أشخاص يكتبون`;
  $('#typingContent').innerHTML = `<span>${escapeHTML(text)}</span><span class="typing-dots"><span></span><span></span><span></span></span>`;
  $('#typingBar').classList.remove('hidden');
}

function handleLocalTyping() {
  if (state.activeChat !== 'general' || !state.chatChannel || !state.ablyConnected) return;
  const hasText = $('#messageInput').value.trim().length > 0;
  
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

async function performSearch(query) {
  const resultsEl = $('#searchResults');
  if (!query.trim()) { resultsEl.classList.add('hidden'); return; }
  
  try {
    const data = await api('/api/users?q=' + encodeURIComponent(query));
    resultsEl.classList.remove('hidden');
    
    if (!data.users || !data.users.length) {
      resultsEl.innerHTML = `<div style="padding:16px;text-align:center;font-size:13px;color:var(--text-3);">لا يوجد نتائج لـ "${escapeHTML(query)}"</div>`;
      return;
    }
    
    resultsEl.innerHTML = data.users.map(u => {
      const avatar = getUserAvatar(u);
      const frameCls = u.avatar_frame ? (getItemById(u.avatar_frame)?.cls || '') : '';
      return `
        <div class="search-result-item" onclick="viewUserProfile('${u.id}')">
          <div class="msg-avatar ${frameCls}" style="width:36px;height:36px;">
            <img src="${escapeHTML(avatar)}" alt="">
          </div>
          <div>
            <div style="font-size:13px;font-weight:700;">${escapeHTML(u.display_name || u.username)}</div>
            <div style="font-size:11px;color:var(--text-3);">@${escapeHTML(u.username)}</div>
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {}
}

async function renderProfileScreen() {
  try {
    const data = await api('/api/users/me');
    const fresh = data.user;
    state.me = { ...state.me, ...fresh };
    try { state.ownedItems = JSON.parse(fresh.owned_items || '[]'); } catch (e) { state.ownedItems = []; }
    saveMe();
  } catch (e) {}
  
  const me = state.me;
  const avatar = getUserAvatar(me);
  const nameCls = me.name_color ? (getItemById(me.name_color)?.cls || '') : '';
  const frameCls = me.avatar_frame ? (getItemById(me.avatar_frame)?.cls || '') : '';
  const days = daysSince(me.created_at || Date.now());
  
  const today = new Date().toISOString().slice(0, 10);
  const lastCheckin = Number(me.last_checkin || 0);
  const lastDate = lastCheckin ? new Date(lastCheckin).toISOString().slice(0, 10) : '';
  const checkedInToday = lastDate === today;
  const streak = Number(me.streak || 0);
  
  const isAdmin = me.isAdmin || me.role === 'admin' || me.role === 'owner';
  
  $('#myProfileContent').innerHTML = `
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
              <div class="name-text ${nameCls}" id="myName">${escapeHTML(me.display_name || me.username)}</div>
              <div class="name-shine ${nameCls}" id="myNameShine">${escapeHTML(me.display_name || me.username)}</div>
            </div>
            <div class="username" id="myUsername">@${escapeHTML(me.username)}</div>
            <div class="role-chip" id="myRole">${getRoleLabel(me.role)}</div>
          </div>
        </div>
        <div class="bio-block">
          <span class="bio-label">Bio</span>
          <span id="myBio">${me.bio ? escapeHTML(me.bio) : 'لا يوجد بايو بعد.'}</span>
        </div>
        <div class="profile-stats">
          <div class="stat"><div class="stat-val" id="myPoints">${Number(me.points || 0).toLocaleString()}</div><div class="stat-lbl">نقاط</div></div>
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
  
  $('#checkinBtn')?.addEventListener('click', handleCheckin);
  $('#logoutBtn')?.addEventListener('click', () => { localStorage.clear(); window.location.replace('/'); });
  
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
  if (state.starInterval) { clearInterval(state.starInterval); state.starInterval = null; }
}

function renderStoreScreen() {
  updatePointsUI();
  
  const nameItems = STORE_ITEMS.filter(i => i.type === 'name');
  const frameItems = STORE_ITEMS.filter(i => i.type === 'frame');
  
  function renderItem(item) {
    const isOwned = state.ownedItems.includes(item.id);
    const isEquipped = (item.type === 'name' && state.me.name_color === item.id) ||
                       (item.type === 'frame' && state.me.avatar_frame === item.id);
    
    let tag = '';
    if (isEquipped) tag = '<div class="store-tag tag-equipped">مُجهز</div>';
    else if (isOwned) tag = '<div class="store-tag tag-owned">مُملوك</div>';
    
    let preview;
    if (item.type === 'name') {
      preview = `<div class="store-preview ${item.cls}">B7R</div>`;
    } else {
      preview = `<div class="store-preview"><div class="frame-preview-circle ${item.cls}" style="color:white;font-weight:900;font-size:16px;">B7R</div></div>`;
    }
    
    let btn;
    if (isEquipped) {
      btn = `<button class="store-buy unequip">إلغاء التجهيز</button>`;
    } else if (isOwned) {
      btn = `<button class="store-buy equip">تجهيز</button>`;
    } else {
      btn = `<button class="store-buy">${item.price.toLocaleString()} 🪙 شراء</button>`;
    }
    
    return `
      <div class="store-item ${isOwned ? 'owned' : ''} ${isEquipped ? 'equipped' : ''}" data-id="${item.id}">
        ${tag}
        ${preview}
        <div class="store-name">${item.name}</div>
        <div class="store-price">${isOwned ? '✓ تملكها' : item.price.toLocaleString() + ' 🪙'}</div>
        ${btn}
      </div>
    `;
  }
  
  $('#storeNamesGrid').innerHTML = nameItems.map(renderItem).join('');
  $('#storeFramesGrid').innerHTML = frameItems.map(renderItem).join('');
  
  $$('#storeNamesGrid .store-item, #storeFramesGrid .store-item').forEach(el => {
    el.addEventListener('click', () => handleStoreClick(el.dataset.id));
  });
}

async function handleStoreClick(itemId) {
  const item = getItemById(itemId);
  if (!item) return;
  
  const isOwned = state.ownedItems.includes(item.id);
  const isEquipped = (item.type === 'name' && state.me.name_color === item.id) ||
                     (item.type === 'frame' && state.me.avatar_frame === item.id);
  
  if (isEquipped) {
    return unequipItem(item);
  }
  if (isOwned) {
    return equipItem(item);
  }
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
  container.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-3);">جاري التحميل...</div>';
  
  try {
    const data = await api('/api/support/ticket');
    if (!data.tickets || !data.tickets.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🎫</div>
          <div class="empty-title">لا يوجد تذاكر</div>
          <div class="empty-desc">لما تبلغ عن مشكلة أو تبعت اقتراح، هتظهر هنا</div>
        </div>
      `;
      return;
    }
    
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
  } catch (e) {
    container.innerHTML = `<div style="padding:40px;text-align:center;color:var(--danger);">${escapeHTML(e.message)}</div>`;
  }
}

function openEditProfile() {
  $('#editName').value = state.me.display_name || state.me.username;
  $('#editBio').value = state.me.bio || '';
  $('#editAvatar').value = state.me.picture || '';
  switchTabDirect('edit-profile');
}

async function saveProfile() {
  const name = $('#editName').value.trim();
  const bio = $('#editBio').value.trim();
  const avatar = $('#editAvatar').value.trim();
  if (!name) { toast('الاسم مطلوب', 'bad'); return; }
  
  const btn = $('#saveProfileBtn');
  btn.disabled = true;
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
    btn.disabled = false;
  }
}

const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);

function bindEvents() {
  $('#sendBtn').addEventListener('click', sendMessage);
  
  $('#messageInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  
  $('#messageInput').addEventListener('input', () => {
    handleLocalTyping();
    const input = $('#messageInput');
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  });
  
  $('#cancelReply').addEventListener('click', cancelReply);
  
  $('#globalSearch').addEventListener('input', (e) => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => performSearch(e.target.value), 400);
  });
  
  $('#saveProfileBtn').addEventListener('click', saveProfile);
  
  $$('[data-theme-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme');
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('majlis_theme', next);
    });
  });
  
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrap') && !e.target.closest('#globalSearch')) {
      const sr = $('#searchResults');
      if (sr && !sr.classList.contains('hidden')) {
        sr.classList.add('hidden');
        $('#globalSearch').value = '';
      }
    }
  });
}

function init() {
  bindEvents();
  switchTab('chats');
  initAbly();
}

document.addEventListener('DOMContentLoaded', init);

window.switchTab = switchTab;
window.openChat = openChat;
window.setReply = setReply;
window.viewUserProfile = viewUserProfile;
window.handleBotButton = handleBotButton;
window.openEditProfile = openEditProfile;
window.openTicketsScreen = openTicketsScreen;
