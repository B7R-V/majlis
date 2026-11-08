const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const token = localStorage.getItem('majlis_token');
if (!token) { window.location.replace('/'); throw new Error('No token'); }

const state = {
  me: JSON.parse(localStorage.getItem('majlis_user') || '{}'),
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
  searchTimer: null
};

if (!state.me.id) {
  localStorage.clear();
  window.location.replace('/');
  throw new Error('No user');
}

const api = (path, opts = {}) => fetch(path, {
  ...opts,
  headers: {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + token,
    ...(opts.headers || {})
  }
}).then(async (r) => {
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) {
    localStorage.clear();
    window.location.replace('/');
    throw new Error('Session expired');
  }
  if (!r.ok || !data.ok) throw new Error(data.error || 'API Error');
  return data;
});

function escapeHTML(str) {
  if (!str) return '';
  return String(str).replace(/[&<>"']/g, match => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[match]));
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

const toastEl = $('#toast');
let toastTimer;
function toast(msg, type = 'ok') {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3000);
}

function updatePointsUI() {
  const pts = Number(state.me.points || 0).toLocaleString();
  if ($('#storeBalance')) $('#storeBalance').textContent = pts;
  if ($('#myPoints')) $('#myPoints').textContent = pts;
}

function updateProfileUI() {
  const avatar = state.me.picture || `https://api.dicebear.com/7.x/avataaars/svg?seed=${state.me.username}`;
  if ($('#myAvatarImg')) $('#myAvatarImg').src = avatar;
  if ($('#myName')) $('#myName').textContent = state.me.display_name || state.me.username;
  if ($('#myNameShine')) $('#myNameShine').textContent = state.me.display_name || state.me.username;
  if ($('#myUsername')) $('#myUsername').textContent = '@' + state.me.username;
  if ($('#myBio')) $('#myBio').textContent = state.me.bio || 'لا يوجد بايو بعد.';
  
  const roleMap = { owner: 'Owner', admin: 'Admin', user: 'Member' };
  if ($('#myRole')) $('#myRole').textContent = roleMap[state.me.role] || 'Member';
  
  if (state.me.isAdmin || state.me.role === 'admin' || state.me.role === 'owner') {
    if ($('#adminPanelBtn')) $('#adminPanelBtn').classList.remove('hidden');
  } else {
    if ($('#adminPanelBtn')) $('#adminPanelBtn').classList.add('hidden');
  }
  
  updatePointsUI();
}

function switchTab(tab) {
  state.activeScreen = tab;
  $$('.screen').forEach(s => s.classList.remove('active'));
  const target = $('#screen-' + tab);
  if (target) target.classList.add('active');
  
  $$('.tab-btn').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  
  const nav = $('#bottomNav');
  if (nav) nav.style.display = 'flex';
  
  if (tab === 'profile') {
    updateProfileUI();
    startStarAnimation();
  } else {
    stopStarAnimation();
  }
  
  if (tab === 'store') updatePointsUI();
}

let starInterval;
function startStarAnimation() {
  stopStarAnimation();
  let toggle = true;
  starInterval = setInterval(() => {
    if (state.activeScreen !== 'profile') return;
    const s1 = $('.star-1');
    const s2 = $('.star-2');
    if (s1 && s2) {
      s1.classList.toggle('show', toggle);
      s2.classList.toggle('show', !toggle);
      toggle = !toggle;
    }
  }, 2000);
}

function stopStarAnimation() {
  if (starInterval) clearInterval(starInterval);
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
  const title = isBot ? 'Support Bot' : 'الشات العام';
  const iconHTML = isBot 
    ? `<div class="item-avatar bot" style="width:36px;height:36px;font-size:20px;">🤖</div>`
    : `<div class="item-avatar group" style="width:36px;height:36px;font-size:16px;">#</div>`;
  
  $('#chatTopBar').innerHTML = `
    <button class="icon-btn" onclick="switchTab('chats')">
      <svg viewBox="0 0 24 24"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
    </button>
    ${iconHTML}
    <div class="header-text">
      <div class="header-name">${title}</div>
      <div class="header-sub"><span class="dot-online"></span> ${isBot ? 'متاح دائماً' : 'متصل الآن'}</div>
    </div>
  `;
  
  $('#messages').innerHTML = '';
  $('#messageInput').value = '';
  $('#replyBar').classList.add('hidden');
  $('#chatClosedBanner').classList.add('hidden');
  
  if (isBot) {
    initBotChat();
  } else {
    loadMessages();
    if (state.pollInterval) clearInterval(state.pollInterval);
    state.pollInterval = setInterval(loadMessages, 10000);
  }
}

function closeChat() {
  if (state.pollInterval) clearInterval(state.pollInterval);
  switchTab('chats');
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
    const avatarSrc = m.picture || (isBotMsg ? 'https://api.dicebear.com/7.x/bottts/svg?seed=support' : `https://api.dicebear.com/7.x/avataaars/svg?seed=${m.username}`);
    avatarHTML = `<div class="msg-avatar"><img src="${escapeHTML(avatarSrc)}" alt=""></div>`;
    
    if (!isBotMsg) {
      authorHTML = `<div class="msg-author">${escapeHTML(m.display_name || m.username)}</div>`;
    } else {
      authorHTML = `<div class="msg-author" style="color:var(--ok)">Support Bot</div>`;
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
    buttonsHTML = `<div class="bot-inline-buttons">` + m.buttons.map(b => 
      `<button class="quick-btn" onclick="handleBotButton('${b.action}', '${m.id}')">${b.icon} ${b.text}</button>`
    ).join('') + `</div>`;
  }

  let contentHTML = escapeHTML(m.content).replace(/\n/g, '<br>');
  
  el.innerHTML = `
    ${avatarHTML}
    <div class="msg-body">
      ${authorHTML}
      <div class="msg-bubble" ${!isBotMsg ? `onclick="setReply('${m.id}')"` : ''}>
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
  }, 50);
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
    console.error('Load messages error:', e);
  }
}

async function sendMessage() {
  const content = $('#messageInput').value.trim();
  if (!content) return;
  
  if (state.activeChat === 'bot') {
    return handleBotMessage(content);
  }
  
  if (state.me.muted) { toast('أنت مكتوم ولا يمكنك الإرسال', 'bad'); return; }
  if (!state.chatOpen) { toast('الشات مغلق حالياً', 'bad'); return; }
  
  const btn = $('#sendBtn');
  btn.disabled = true;
  
  try {
    const body = { content };
    if (state.replyTarget) body.reply_to = state.replyTarget.id;
    
    const data = await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify(body)
    });
    
    $('#messageInput').value = '';
    $('#messageInput').style.height = 'auto';
    cancelReply();
    
    renderMessage(data.message);
    
    if (data.new_points !== undefined) {
      state.me.points = data.new_points;
      localStorage.setItem('majlis_user', JSON.stringify(state.me));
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
    id: 'bot-welcome',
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
  let userText = '';
  if (action === 'report') userText = 'أريد الإبلاغ عن مشكلة';
  if (action === 'suggest') userText = 'لدي اقتراح';
  if (action === 'faq') userText = 'أسئلة شائعة';
  
  const fakeUserMsg = {
    id: 'u-' + Date.now(),
    user_id: state.me.id,
    content: userText,
    created_at: Date.now()
  };
  renderMessage(fakeUserMsg, true);
  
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
      botReply('💡 كيف أكسب نقاط؟\n\n• +5 نقاط مع كل رسالة في الشات\n• مكافآت من المطور\n\nرصيدك الحالي: ' + Number(state.me.points).toLocaleString() + ' 🪙');
    } else if (action === 'faq_username') {
      state.botFlow = null;
      botReply('✏️ إزاي أغير اسمي؟\n\n• روح لتاب "حسابي"\n• اضغط "تعديل الملف"\n• غيّر الاسم واضغط "حفظ"');
    } else if (action === 'back') {
      state.botFlow = null;
      initBotChat();
    }
  }, 600);
}

function handleBotMessage(text) {
  const userMsg = {
    id: 'u-' + Date.now(),
    user_id: state.me.id,
    content: text,
    created_at: Date.now()
  };
  renderMessage(userMsg, true);
  $('#messageInput').value = '';
  
  if (state.botFlow === 'report') {
    state.botFlow = null;
    setTimeout(() => {
      botReply('✅ تم استلام بلاغك بنجاح!\nرقم التذكرة: #TKT-' + Math.floor(Math.random() * 9000 + 1000) + '\nهنرد عليك في أقرب وقت. شكراً لمساعدتك! 🙏');
    }, 1000);
  } else if (state.botFlow === 'suggest') {
    state.botFlow = null;
    setTimeout(() => {
      botReply('✅ تم استلام اقتراحك!\nهنراجعه ونفكر فيه بجدية. شكراً إنك بتساعدنا نطور مجلس 💙');
    }, 1000);
  } else {
    setTimeout(() => {
      botReply('أنا هنا للمساعدة! اختار من الأزرار اللي فوق أو اكتب استفسارك 👆', true, [
        { text: 'إبلاغ عن مشكلة', icon: '🚨', action: 'report' },
        { text: 'اقتراح ميزة', icon: '💡', action: 'suggest' }
      ]);
    }, 1000);
  }
}

function botReply(text, withButtons = false, buttons = null) {
  const typingId = 'typing-bot';
  if (!document.getElementById(typingId)) {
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
  }
  
  setTimeout(() => {
    const te = document.getElementById(typingId);
    if (te) te.remove();
    
    const msg = {
      id: 'b-' + Date.now(),
      user_id: 'bot',
      content: text,
      created_at: Date.now(),
      buttons: withButtons ? buttons : null
    };
    renderMessage(msg, true);
  }, 1200);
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
        localStorage.setItem('majlis_user', JSON.stringify(state.me));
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
        localStorage.setItem('majlis_user', JSON.stringify(state.me));
        updateProfileUI();
        toast('تم تحديث صلاحياتك', 'ok');
      }
    });

    state.ablyConnected = true;
  } catch (e) {
    console.error('Ably init error:', e);
  }
}

function renderTypingIndicator() {
  const names = Array.from(state.typingUsers.values()).filter(v => typeof v === 'string');
  if (!names.length) {
    $('#typingBar').classList.add('hidden');
    return;
  }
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
  if (!query.trim()) {
    resultsEl.classList.add('hidden');
    return;
  }
  
  try {
    const data = await api('/api/users?q=' + encodeURIComponent(query));
    resultsEl.classList.remove('hidden');
    
    if (!data.users || !data.users.length) {
      resultsEl.innerHTML = `<div style="padding:16px;text-align:center;font-size:13px;color:var(--text-3);">لا يوجد نتائج لـ "${escapeHTML(query)}"</div>`;
      return;
    }
    
    resultsEl.innerHTML = data.users.map(u => {
      const avatar = u.picture || `https://api.dicebear.com/7.x/avataaars/svg?seed=${u.username}`;
      return `
        <div class="search-result-item" onclick="toast('الملف الشخصي لـ @${escapeHTML(u.username)} هيتاح قريباً', 'ok')">
          <div class="msg-avatar" style="width:36px;height:36px;">
            <img src="${escapeHTML(avatar)}" alt="">
          </div>
          <div>
            <div style="font-size:13px;font-weight:700;">${escapeHTML(u.display_name || u.username)}</div>
            <div style="font-size:11px;color:var(--text-3);">@${escapeHTML(u.username)}</div>
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    console.error(e);
  }
}

function openEditProfile() {
  $('#editName').value = state.me.display_name || state.me.username;
  $('#editBio').value = state.me.bio || '';
  $('#editAvatar').value = state.me.picture || '';
  switchTab('edit-profile');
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
    localStorage.setItem('majlis_user', JSON.stringify(state.me));
    
    updateProfileUI();
    toast('تم حفظ التغييرات', 'ok');
    switchTab('profile');
  } catch (e) {
    toast(e.message, 'bad');
  } finally {
    btn.disabled = false;
  }
}

function buyItem(name, price) {
  if (state.me.points < price) {
    toast('رصيدك غير كافٍ', 'bad');
    return;
  }
  
  const confirm = window.confirm(`هل أنت متأكد من شراء "${name}" بـ ${price} نقطة؟`);
  if (!confirm) return;
  
  state.me.points -= price;
  localStorage.setItem('majlis_user', JSON.stringify(state.me));
  updatePointsUI();
  
  toast(`تم شراء "${name}" بنجاح! 🎉`, 'ok');
}

const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);

function bindEvents() {
  $('#sendBtn').addEventListener('click', sendMessage);
  
  $('#messageInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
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
  
  $('#logoutBtn').addEventListener('click', () => {
    localStorage.clear();
    window.location.replace('/');
  });
  
  $('#saveProfileBtn').addEventListener('click', saveProfile);
  
  $$('[data-theme-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('majlis_theme', next);
    });
  });
}

function init() {
  bindEvents();
  updateProfileUI();
  switchTab('chats');
  initAbly();
}

document.addEventListener('DOMContentLoaded', init);
