/* ============================================================================
   مجلس — demo mode
   ----------------------------------------------------------------------------
   Turns the real app into a working demo with no backend: wraps window.fetch,
   answers every /api/* call the app makes with fake JSON, keeps state in memory
   and in localStorage, and stubs Ably so realtime bits (typing, new messages,
   points events) still feel alive.

   Load it only on preview hosts. It never touches the network.
   ============================================================================ */
(function () {
  if (window.__majlisDemo) return;
  window.__majlisDemo = true;

  var LS = 'majlis_demo_v1';
  var TOKEN = 'demo-token';
  var NOW = Date.now();
  var MIN = 60000;

  /* ---------------------------------------------------------------- state */

  function seed() {
    var users = [
      { id: 'u-me', username: 'b7r', display_name: 'B7R', email: 'b7r@majlis.demo', picture: '',
        bio: 'ببني حاجات صغيرة على النت.', role: 'owner', verified: true, banned: false, muted: false,
        points: 1240, name_color: '', avatar_frame: '', owned_items: '["nc-cyan","fr-gold"]',
        streak: 4, last_checkin: NOW - 86400000, created_at: NOW - 86400000 * 40,
        username_changed_at: 0, name_changed_at: 0, last_seen: NOW, cover: '' },
      { id: 'u-sara', username: 'sara', display_name: 'سارة الحربي', email: 'sara@majlis.demo', picture: '',
        role: 'owner', verified: true, banned: false, muted: false, points: 18240, name_color: '',
        avatar_frame: '', owned_items: '[]', created_at: NOW - 86400000 * 300, last_seen: NOW },
      { id: 'u-omar', username: 'omar', display_name: 'عمر', email: 'omar@majlis.demo', picture: '',
        role: 'admin', verified: true, banned: false, muted: false, points: 6420, name_color: '',
        avatar_frame: '', owned_items: '[]', created_at: NOW - 86400000 * 220, last_seen: NOW },
      { id: 'u-noura', username: 'noura', display_name: 'نورة', email: 'noura@majlis.demo', picture: '',
        role: 'user', verified: true, banned: false, muted: false, points: 910, name_color: 'nc-gold',
        avatar_frame: '', owned_items: '["nc-gold"]', created_at: NOW - 86400000 * 120, last_seen: NOW },
      { id: 'u-abd', username: 'abdullah', display_name: 'عبدالله', email: 'abd@majlis.demo', picture: '',
        role: 'user', verified: false, banned: false, muted: false, points: 120, name_color: '',
        avatar_frame: '', owned_items: '[]', created_at: NOW - 86400000 * 60, last_seen: NOW },
      { id: 'u-test', username: 'test', display_name: 'Test User', email: 'test@test', picture: '',
        role: 'user', verified: true, banned: false, muted: false, points: 480, name_color: '',
        avatar_frame: '', owned_items: '[]', created_at: NOW - 86400000 * 15, last_seen: NOW },
      { id: 'u-khaled', username: 'khaled', display_name: 'خالد', email: 'khaled@majlis.demo', picture: '',
        role: 'user', verified: false, banned: true, muted: true, points: 0, name_color: '',
        avatar_frame: '', owned_items: '[]', created_at: NOW - 86400000 * 30, last_seen: NOW }
    ];

    function msg(id, uid, text, minsAgo, extra) {
      var u = users.filter(function (x) { return x.id === uid; })[0] || users[0];
      var m = {
        id: id,
        user_id: uid,
        username: u.username,
        display_name: u.display_name,
        picture: u.picture || '',
        name_color: u.name_color || '',
        avatar_frame: u.avatar_frame || '',
        content: text,
        created_at: NOW - minsAgo * MIN,
        is_deleted: false,
        deleted_by: ''
      };
      if (extra) for (var k in extra) m[k] = extra[k];
      return m;
    }

    var messages = [
      msg('m01', 'u-sara', 'السلام عليكم، الملف اللي بعتّه امبارح وصل؟', 58),
      msg('m02', 'u-omar', 'وصل، قريت أول جزء منه وفيه حاجات عجبتني.', 54),
      msg('m03', 'u-me', 'تمام، لو في أي ملاحظة اكتبها هنا. أنا فاضية بعد العصر وبعد المغرب، فلو عايز نتكلم في التفاصيل ابعتلي وقت يناسبك.', 50),
      msg('m04', 'u-noura', 'أنا كمان شوفته، الشغل نضيف بس محتاج مساحة أكبر شوية في الأول.', 42),
      msg('m05', 'u-abd', 'معاكم في النقطة دي.', 40),
      msg('m06', 'u-sara', 'خلاص، نجرب بكرة الصبح ونشوف.', 22, { reply_to: 'm03' }),
      msg('m07', 'u-omar', 'أهلاً بيكم في مجلس، أي حد جديد يعرّف بنفسه هنا 👋', 18),
      msg('m08', 'u-khaled', 'رسالة اتشالت من الإدارة.', 12, { is_deleted: true, deleted_by: 'admin' }),
      msg('m09', 'u-noura', 'الاجتماع بكرة الساعة ٨، متنسوش.', 6),
      msg('m10', 'u-me', 'متنساش تبعتلي الملف بعد ما تخلص.', 3)
    ];

    return {
      v: 1,
      meId: 'u-me',
      users: users,
      messages: messages,
      tickets: [
        { id: 'T-1042', type: 'report', status: 'replied',
          content: 'الرسايل بتتأخر لما أكون على الشبكة الضعيفة.',
          reply: 'شكراً، اتبعت للفريق واتظبط في التحديث الجاي.', created_at: NOW - 86400000 * 3 },
        { id: 'T-1051', type: 'suggestion', status: 'pending',
          content: 'ياريت يبقى فيه وضع أغمق للشاشات الكبيرة.', reply: '', created_at: NOW - 86400000 }
      ],
      chatOpen: true,
      notifications: [
        { id: 'N-1', type: 'welcome', title: 'أهلاً بيك في مجلس', body: 'اتفضل اتفرج على الشات العام والمتجر.', read: false, created_at: NOW - 3600000 },
        { id: 'N-2', type: 'points_added', title: 'نقاط جديدة', body: 'تمت إضافة 50 نقطة لرصيدك 🎉', read: false, created_at: NOW - 1800000 }
      ],
      bot: {
        welcome: 'أهلاً بيك يا {name}! 👋\nأنا Support Bot. إزاي أقدر أساعدك النهارده؟',
        canned: [
          { q: 'ازاي اغير اسمي', a: 'من حسابي ثم تعديل الملف، وتقدر تغيّر الاسم الظاهر مرة كل ٣٠ يوم.' },
          { q: 'النقاط بتتجاب ازاي', a: 'تسجيل الحضور اليومي، والمشاركة في الشات العام، وهدايا الإدارة.' },
          { q: 'الشات مقفول', a: 'الإدارة بتقفل الشات وقت الصيانة، وهتلاقي إشعار أول ما يفتح.' }
        ],
        auto: {
          welcome: 'أهلاً بيك في مجلس 👋',
          ticket_created: 'استلمت تذكرتك رقم {id}. هنرد عليك في أقرب وقت.',
          ticket_replied: 'تم الرد على تذكرتك #{id}.',
          points_added: 'تمت إضافة {value} نقطة لرصيدك 🎉',
          verified: 'تم توثيق حسابك ✅'
        }
      },
      rooms: [
        { id: 'ch-updates', kind: 'channel', name: 'التحديثات', slug: 'updates', owner_id: '', status: 'live', created_at: NOW - 86400000 * 30, picture: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#1a1a1f"/><path d="M20 34l8 8 16-18" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/></svg>') },
        { id: 'ch-support', kind: 'channel', name: 'الدعم', slug: 'support', owner_id: '', status: 'live', banned: true, created_at: NOW - 86400000 * 30 },
        { id: 'ch-announce', kind: 'channel', name: 'الإعلانات', slug: 'announcements', owner_id: '', status: 'live', created_at: NOW - 86400000 * 30 },
        { id: 'ch-me', kind: 'channel', name: 'قناتي', slug: 'me', owner_id: 'u-me', status: 'live', created_at: NOW - 86400000 * 20 },
        { id: 'gr-design', kind: 'group', name: 'فريق التصميم', slug: '', owner_id: 'u-sara', status: 'live', created_at: NOW - 86400000 * 10, members: ['u-sara', 'u-omar', 'u-noura', 'u-me'] },
        { id: 'gr-work', kind: 'group', name: 'مجموعة الشغل', slug: '', owner_id: 'u-me', status: 'live', created_at: NOW - 86400000 * 4, members: ['u-me', 'u-omar', 'u-abd'] }
      ],
      roomMessages: {
        'ch-updates': [
          { id: 'rm1', user_id: 'u-omar', content: 'نزل تحديث جديد للواجهة، جرّبوه وقولولي رأيكم.', created_at: NOW - 7200000 },
          { id: 'rm2', user_id: 'u-me', content: 'شغال تمام عندي 👍', created_at: NOW - 5400000 }
        ],
        'ch-support': [
          { id: 'rm3', user_id: 'u-noura', content: 'لو حد عنده مشكلة في تسجيل الدخول يكتب هنا.', created_at: NOW - 3600000 }
        ],
        'ch-announce': [
          { id: 'rm4', user_id: 'u-sara', content: 'اجتماع الأسبوع يوم الأحد الساعة ٨ مساءً.', created_at: NOW - 10800000 }
        ],
        'ch-me': [
          { id: 'rm5', user_id: 'u-me', content: 'هكتب هنا أي حاجة تخص شغلي.', created_at: NOW - 1800000 }
        ],
        'gr-design': [
          { id: 'rm6', user_id: 'u-sara', content: 'نجمع الأفكار النهاردة ونقرر بكرة.', created_at: NOW - 900000 },
          { id: 'rm7', user_id: 'u-omar', content: 'معايا ٣ اتجاهات جاهزة.', created_at: NOW - 600000 }
        ]
      },
      reactions: [
        { messageId: 'rm1', roomId: 'ch-updates', userId: 'u-me', emoji: '👍', created_at: NOW - 6000000 },
        { messageId: 'rm1', roomId: 'ch-updates', userId: 'u-sara', emoji: '👍', created_at: NOW - 5000000 },
        { messageId: 'rm6', roomId: 'gr-design', userId: 'u-noura', emoji: '🔥', created_at: NOW - 800000 }
      ],
      unread: { bot: 2, public: 3, rooms: { 'ch-updates': 2, 'gr-design': 1 } },
      dms: [
        { id: 'dm-u-me--u-sara', a: 'u-me', b: 'u-sara', last_text: 'وهبعتلك الملف بعد شوية', last_at: NOW - 900000, unread: 2 },
        { id: 'dm-u-me--u-omar', a: 'u-me', b: 'u-omar', last_text: 'تمام، نتكلم بكرة', last_at: NOW - 5400000, unread: 0 }
      ],
      dmMessages: {
        'dm-u-me--u-sara': [
          { id: 'dm1', user_id: 'u-sara', content: 'الملف اللي بعتّه امبارح وصل؟', created_at: NOW - 3600000 },
          { id: 'dm2', user_id: 'u-me', content: 'وصل، قريت أول جزء منه', created_at: NOW - 3000000 },
          { id: 'dm3', user_id: 'u-sara', content: 'تمام، مستنيه رأيك', created_at: NOW - 1200000 },
          { id: 'dm4', user_id: 'u-sara', content: 'وهبعتلك الملف بعد شوية', created_at: NOW - 900000 }
        ],
        'dm-u-me--u-omar': [
          { id: 'dm5', user_id: 'u-omar', content: 'هتبعتلي التقرير؟', created_at: NOW - 7200000 },
          { id: 'dm6', user_id: 'u-me', content: 'تمام، نتكلم بكرة', created_at: NOW - 5400000 }
        ]
      },
      botMessages: [
        { id: 'B-1', content: 'أنا Support Bot. أي حاجة تحتاجها، أنا هنا.', kind: 'welcome', created_at: NOW - 86400000 },
        { id: 'B-2', content: 'تم توثيق حسابك ✅', kind: 'verified', created_at: NOW - 7200000 },
        { id: 'B-3', content: 'تم استلام هدية من الإدارة\n+50 نقطة', kind: 'points_added', created_at: NOW - 5400000 },
        { id: 'B-4', content: 'تم الرد على تذكرتك\nشكراً، اتبعت للفريق واتظبط في التحديث الجاي.', kind: 'ticket_replied', created_at: NOW - 3600000 },
        { id: 'B-5', content: 'رسالة من الإدارة\nصيانة بكرة الساعة ١٠ بالليل، الشات هيتقفل نص ساعة.', kind: 'admin_message', created_at: NOW - 1800000 }
      ],
      seq: 100
    };
  }

  var db = null;
  try { db = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { db = null; }
  if (!db || !db.users || !db.users.length) { db = seed(); persist(); }
  if (!db.notifications) db.notifications = [];
  if (!db.unread) db.unread = { bot: 0, public: 0, rooms: {} };
  if (!db.unread.rooms) db.unread.rooms = {};
  if (!db.bot) db.bot = seed().bot;
  if (!db.rooms) { var sd = seed(); db.rooms = sd.rooms; db.roomMessages = sd.roomMessages; db.reactions = sd.reactions; }
  if (!db.dms) { var sd2 = seed(); db.dms = sd2.dms; db.dmMessages = sd2.dmMessages; }
  if (!db.botMessages) db.botMessages = seed().botMessages;

  function persist() {
    try { localStorage.setItem(LS, JSON.stringify(db)); } catch (e) {}
  }
  function me() {
    return db.users.filter(function (u) { return u.id === db.meId; })[0] || db.users[0];
  }
  function findUser(id) {
    return db.users.filter(function (u) { return u.id === id; })[0] || null;
  }
  function notify(userId, type, title, body) {
    var text = title && body && title !== body ? title + '\n' + body : (body || title || '');
    db.botMessages.push({ id: nextId('B'), content: String(text).slice(0, 800), kind: type, created_at: Date.now() });
    db.notifications.unshift({
      id: nextId('N'), user_id: userId, type: type, title: title, body: body,
      read: false, created_at: Date.now()
    });
    persist();
  }

  function nextId(prefix) {
    db.seq = (db.seq || 100) + 1;
    return prefix + '-' + db.seq;
  }

  /* the shape the app expects from /api/users/me */
  function publicMe(u) {
    return {
      id: u.id, username: u.username, display_name: u.display_name, picture: u.picture || '',
      cover: u.cover || '', bio: u.bio || '', role: u.role, verified: !!u.verified,
      isAdmin: u.role === 'admin' || u.role === 'owner', banned: !!u.banned, muted: !!u.muted,
      points: Number(u.points || 0), name_color: u.name_color || '', avatar_frame: u.avatar_frame || '',
      owned_items: u.owned_items || '[]', streak: Number(u.streak || 0),
      last_checkin: Number(u.last_checkin || 0), created_at: Number(u.created_at || NOW),
      username_changed_at: 0, name_changed_at: 0
    };
  }

  function startSession(email) {
    var u = me();
    if (email) { u.email = email; if (email === 'test@test') { u.username = 'test'; u.display_name = 'Test User'; } }
    persist();
    try {
      localStorage.setItem('majlis_token', TOKEN);
      localStorage.setItem('majlis_user', JSON.stringify(publicMe(u)));
    } catch (e) {}
    return { ok: true, token: TOKEN, user: publicMe(u) };
  }

  /* ---------------------------------------------------------------- ably */

  var bus = {};
  function emit(channel, event, data) {
    var key = channel + '::' + event;
    (bus[key] || []).forEach(function (cb) {
      try { cb({ data: data }); } catch (e) {}
    });
  }

  function FakeRealtime() {
    var channels = {};
    this.channels = {
      get: function (name) {
        if (!channels[name]) {
          channels[name] = {
            subscribe: function (event, cb) {
              var key = name + '::' + event;
              (bus[key] = bus[key] || []).push(cb);
              return Promise.resolve();
            },
            publish: function (event, data) {
              emit(name, event, data);
              return Promise.resolve();
            }
          };
        }
        return channels[name];
      }
    };
    this.connection = { on: function () {}, once: function () {}, state: 'connected' };
    this.close = function () {};
  }
  try {
    Object.defineProperty(window, 'Ably', {
      value: { Realtime: FakeRealtime },
      writable: false,
      configurable: false
    });
  } catch (e) {
    window.Ably = { Realtime: FakeRealtime };
  }

  /* ------------------------------------------------------------ fetch shim */

  function reply(status, obj) {
    return new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function body(init) {
    try { return init && init.body ? JSON.parse(init.body) : {}; } catch (e) { return {}; }
  }

  var realFetch = window.fetch.bind(window);

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var path = url, query = {};
    try {
      var u = new URL(url, location.origin);
      path = u.pathname;
      u.searchParams.forEach(function (v, k) { query[k] = v; });
    } catch (e) {}

    /* anything that is not the app's own api goes to the network untouched */
    if (path.indexOf('/api/') !== 0) return realFetch(input, init);

    var data = body(init);

    /* ---- auth ---- */
    if (path === '/api/auth/login' && method === 'POST') {
      var email = String(data.email || '').trim().toLowerCase();
      var pass = String(data.password || '');
      if (pass === 'proot' || email === 'test@test') return Promise.resolve(reply(200, startSession(email)));
      return Promise.resolve(reply(401, { ok: false, error: 'البريد أو كلمة المرور غلط (جرّب proot)' }));
    }
    if (path === '/api/auth/google-start') {
      var s = startSession('');
      return Promise.resolve(reply(200, { ok: true, url: '/chat' }));
    }

    /* ---- me ---- */
    if (path === '/api/users/me' && method === 'GET') {
      return Promise.resolve(reply(200, { ok: true, user: publicMe(me()) }));
    }
    if (path === '/api/users/me' && method === 'POST') {
      var u0 = me();
      if (typeof data.display_name === 'string' && data.display_name.trim()) u0.display_name = data.display_name.trim();
      if (typeof data.bio === 'string') u0.bio = data.bio;
      if (typeof data.picture === 'string') u0.picture = data.picture;
      persist();
      return Promise.resolve(reply(200, { ok: true, user: publicMe(u0) }));
    }

    /* ---- users ---- */
    if (path === '/api/users' && method === 'GET') {
      if (query.id) {
        var one = findUser(query.id);
        if (!one) return Promise.resolve(reply(404, { ok: false, error: 'User not found' }));
        return Promise.resolve(reply(200, { ok: true, user: {
          id: one.id, username: one.username, display_name: one.display_name, picture: one.picture || '',
          cover: '', bio: one.bio || '', role: one.role, verified: !!one.verified, banned: !!one.banned,
          points: Number(one.points || 0), name_color: one.name_color || '', avatar_frame: one.avatar_frame || '',
          owned_items: one.owned_items || '[]', created_at: Number(one.created_at || NOW)
        } }));
      }
      var q = String(query.q || '').toLowerCase();
      var found = db.users.filter(function (u) {
        if (u.id === 'support-bot') return false;
        return !q || u.username.toLowerCase().indexOf(q) >= 0 || (u.display_name || '').toLowerCase().indexOf(q) >= 0;
      }).slice(0, 20).map(function (u) {
        return { id: u.id, username: u.username, display_name: u.display_name, picture: u.picture || '',
                 role: u.role, verified: !!u.verified, points: Number(u.points || 0) };
      });
      return Promise.resolve(reply(200, { ok: true, users: found }));
    }

    /* ---- messages ---- */
    if (path === '/api/messages' && method === 'GET') {
      var after = Number(query.after || 0);
      var limit = Number(query.limit || 50);
      var list = db.messages.filter(function (m) { return !after || m.created_at > after; });
      list = list.slice(-limit);
      return Promise.resolve(reply(200, { ok: true, messages: list, chat_open: !!db.chatOpen }));
    }
    if (path === '/api/messages' && method === 'POST') {
      if (!db.chatOpen) return Promise.resolve(reply(403, { ok: false, error: 'الشات مغلق حالياً' }));
      var u1 = me();
      var m = {
        id: nextId('m'),
        user_id: u1.id,
        username: u1.username,
        display_name: u1.display_name,
        picture: u1.picture || '',
        name_color: u1.name_color || '',
        avatar_frame: u1.avatar_frame || '',
        content: String(data.content || '').slice(0, 2000),
        created_at: Date.now(),
        is_deleted: false,
        deleted_by: ''
      };
      if (data.reply_to) m.reply_to = data.reply_to;
      db.messages.push(m);
      u1.points = Number(u1.points || 0) + 5;
      persist();
      scheduleReply(m);
      return Promise.resolve(reply(200, { ok: true, message: m, new_points: u1.points }));
    }
    if (path === '/api/messages' && method === 'DELETE') {
      var delId = query.id;
      db.messages.forEach(function (m2) {
        if (m2.id === delId) { m2.is_deleted = true; m2.deleted_by = 'admin'; }
      });
      persist();
      return Promise.resolve(reply(200, { ok: true }));
    }

    /* ---- bot config ---- */
    if (path === '/api/bot/config') {
      if (method === 'POST') {
        var next = {
          welcome: String(data.welcome || db.bot.welcome).slice(0, 600),
          canned: (Array.isArray(data.canned) ? data.canned : db.bot.canned)
            .filter(function (c) { return c && c.q && c.a; })
            .slice(0, 40)
            .map(function (c) { return { q: String(c.q).slice(0, 160), a: String(c.a).slice(0, 800) }; }),
          auto: Object.assign({}, db.bot.auto, data.auto || {})
        };
        db.bot = next;
        persist();
        return Promise.resolve(reply(200, { ok: true, config: next }));
      }
      return Promise.resolve(reply(200, { ok: true, config: db.bot }));
    }

    /* ---- bot thread ---- */
    if (path === '/api/bot/messages') {
      if (method === 'POST') {
        var btxt = String(data.content || '').trim().slice(0, 800);
        if (!btxt) return Promise.resolve(reply(400, { ok: false, error: 'Empty' }));
        var bid = nextId('B');
        db.botMessages.push({ id: bid, content: btxt, kind: data.kind === 'bot' ? 'bot' : 'user', created_at: Date.now() });
        persist();
        return Promise.resolve(reply(200, { ok: true, id: bid }));
      }
      db.unread.bot = 0;
      persist();
      var bmsgs = db.botMessages.map(function (m) { return Object.assign({}, m); });
      return Promise.resolve(reply(200, { ok: true, messages: bmsgs }));
    }

    /* ---- notifications ---- */
    if (path === '/api/notifications') {
      if (method === 'POST') {
        var ids = data && Array.isArray(data.ids) ? data.ids : null;
        db.notifications.forEach(function (n) {
          if (n.user_id && n.user_id !== db.meId) return;
          if (!ids || ids.indexOf(n.id) >= 0) n.read = true;
        });
        persist();
        return Promise.resolve(reply(200, { ok: true }));
      }
      var mine = db.notifications.filter(function (n) { return !n.user_id || n.user_id === db.meId; });
      return Promise.resolve(reply(200, { ok: true, notifications: mine.slice(0, 30) }));
    }

    /* ---- admin tickets ---- */
    if (path === '/api/admin/tickets') {
      if (method === 'POST') {
        var tid = data.ticketId, replyText = String(data.reply || '').trim();
        if (!tid || !replyText) return Promise.resolve(reply(400, { ok: false, error: 'Missing fields' }));
        db.tickets.forEach(function (t) {
          if (t.id === tid) { t.reply = replyText; t.status = 'replied'; t.replied_at = Date.now(); }
        });
        notify('u-me', 'ticket_replied', 'تم الرد على تذكرتك', '#' + tid + ' — ' + replyText.slice(0, 120));
        persist();
        return Promise.resolve(reply(200, { ok: true }));
      }
      var tk = db.tickets.map(function (t) {
        return Object.assign({}, t, { username: 'b7r', display_name: 'B7R', picture: '', points: 0 });
      });
      return Promise.resolve(reply(200, { ok: true, tickets: tk }));
    }

    /* ---- admin broadcast ---- */
    if (path === '/api/admin/broadcast') {
      var msgText = String(data.content || '').trim().slice(0, 1000);
      if (!msgText) return Promise.resolve(reply(400, { ok: false, error: 'Empty message' }));
      var targets = data.everyone ? db.users.filter(function (u) { return u.id !== 'u-khaled'; }).map(function (u) { return u.id; })
                                  : (data.userId ? [data.userId] : []);
      targets.forEach(function (id) { notify(id, 'admin_message', 'رسالة من الإدارة', msgText); });
      return Promise.resolve(reply(200, { ok: true, sent: targets.length }));
    }

    /* ---- user search: prefix, then substring, then edit distance ---- */
    if (path === '/api/users/search') {
      var needle = String(query.q || '').toLowerCase().trim();
      function dist(a, b) {
        if (Math.abs(a.length - b.length) > 3) return 99;
        var prev = [];
        for (var j = 0; j <= b.length; j++) prev[j] = j;
        for (var i = 1; i <= a.length; i++) {
          var cur = [i];
          for (var k = 1; k <= b.length; k++) {
            cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
          }
          prev = cur;
        }
        return prev[b.length];
      }
      var cands = db.users.filter(function (u) { return u.id !== db.meId && !u.banned; });
      var ranked = cands.map(function (u) {
        var un = String(u.username || '').toLowerCase(), dn = String(u.display_name || '').toLowerCase();
        var sc = 0;
        if (!needle) sc = 10;
        else if (un.indexOf(needle) === 0 || dn.indexOf(needle) === 0) sc = 100;
        else if (un.indexOf(needle) >= 0 || dn.indexOf(needle) >= 0) sc = 70;
        else {
          var d1 = Math.min(dist(un, needle), dist(dn, needle));
          var tol = needle.length <= 4 ? 1 : 2;
          if (d1 <= tol) sc = 50 - d1 * 10;
          else if (un.indexOf(needle.slice(0, Math.max(2, needle.length - 1))) >= 0) sc = 20;
        }
        return { u: u, sc: sc };
      }).filter(function (x) { return x.sc > 0; });
      ranked.sort(function (a, b) { return b.sc - a.sc; });
      return Promise.resolve(reply(200, { ok: true, users: ranked.slice(0, 12).map(function (x) {
        var u = x.u;
        return { id: u.id, username: u.username, display_name: u.display_name, picture: u.picture || '',
                 role: u.role, verified: !!u.verified, points: Number(u.points || 0),
                 name_color: u.name_color || '', avatar_frame: u.avatar_frame || '' };
      }) }));
    }

    /* ---- direct messages ---- */
    if (path === '/api/dms') {
      if (method === 'POST') {
        var toId = data.to, dmText = String(data.content || '').trim().slice(0, 2000);
        if (!toId || !dmText) return Promise.resolve(reply(400, { ok: false, error: 'Missing fields' }));
        var key = 'dm-' + [db.meId, toId].sort().join('--');
        db.dmMessages[key] = db.dmMessages[key] || [];
        var meU2 = me();
        var dmMsg = {
          id: nextId('dm'), user_id: meU2.id, username: meU2.username, display_name: meU2.display_name,
          picture: meU2.picture || '', name_color: meU2.name_color || '', avatar_frame: meU2.avatar_frame || '',
          content: dmText, created_at: Date.now()
        };
        db.dmMessages[key].push(dmMsg);
        var th = db.dms.filter(function (x) { return x.id === key; })[0];
        if (!th) { th = { id: key, a: db.meId, b: toId, unread: 0 }; db.dms.push(th); }
        th.last_text = dmText; th.last_at = dmMsg.created_at;
        persist();
        setTimeout(function () {
          var peer = findUser(toId);
          if (!peer) return;
          var auto = { id: nextId('dm'), user_id: peer.id, username: peer.username, display_name: peer.display_name,
                       picture: peer.picture || '', name_color: peer.name_color || '', avatar_frame: peer.avatar_frame || '',
                       content: 'تمام، وصلني 👌', created_at: Date.now() };
          db.dmMessages[key].push(auto);
          th.last_text = auto.content; th.last_at = auto.created_at;
          persist();
          if (window.__refreshDm) window.__refreshDm();
        }, 2500);
        return Promise.resolve(reply(200, { ok: true, message: dmMsg }));
      }
      if (query.with) {
        var wkey = 'dm-' + [db.meId, query.with].sort().join('--');
        var list2 = (db.dmMessages[wkey] || []).map(function (m) {
          var u = findUser(m.user_id) || {};
          return Object.assign({}, m, {
            username: m.username || u.username || '',
            display_name: m.display_name || u.display_name || u.username || '',
            picture: m.picture || u.picture || '',
            name_color: m.name_color || u.name_color || '',
            avatar_frame: m.avatar_frame || u.avatar_frame || ''
          });
        });
        var t2 = db.dms.filter(function (x) { return x.id === wkey; })[0];
        if (t2) { t2.unread = 0; persist(); }
        return Promise.resolve(reply(200, { ok: true, messages: list2 }));
      }
      var threads = db.dms.map(function (t) {
        var peerId = t.a === db.meId ? t.b : t.a;
        var p = findUser(peerId) || {};
        return { id: t.id, peer: { id: peerId, username: p.username || '', display_name: p.display_name || p.username || '',
                 picture: p.picture || '', verified: !!p.verified, name_color: p.name_color || '', avatar_frame: p.avatar_frame || '' },
                 last_text: t.last_text || '', last_at: t.last_at || 0, unread: t.unread || 0 };
      }).sort(function (a, b) { return (b.last_at || 0) - (a.last_at || 0); });
      return Promise.resolve(reply(200, { ok: true, threads: threads }));
    }

    /* ---- unread counts ---- */
    if (path === '/api/unread') {
      var roomsU = {};
      Object.keys(db.unread.rooms || {}).forEach(function (k) {
        var n = Number(db.unread.rooms[k] || 0);
        if (n > 0) roomsU[k] = n;
      });
      var dmN = db.dms.reduce(function (sum, t) { return sum + Number(t.unread || 0); }, 0);
      var botN = Number(db.unread.bot || 0);
      var pubN = Number(db.unread.public || 0);
      var totalN = botN + pubN + dmN + Object.keys(roomsU).reduce(function (sum, k) { return sum + roomsU[k]; }, 0);
      return Promise.resolve(reply(200, { ok: true, bot: botN, public: pubN, dm: dmN, rooms: roomsU, total: totalN }));
    }
    if (path === '/api/read' && method === 'POST') {
      var rScope = data.scope;
      if (rScope === 'room' && data.id) { db.unread.rooms[data.id] = 0; persist(); return Promise.resolve(reply(200, { ok: true })); }
      if (rScope === 'public') { db.unread.public = 0; persist(); return Promise.resolve(reply(200, { ok: true })); }
      if (rScope === 'bot') { db.unread.bot = 0; persist(); return Promise.resolve(reply(200, { ok: true })); }
      return Promise.resolve(reply(400, { ok: false, error: 'Bad scope' }));
    }

    /* ---- rooms: channels + groups ---- */
    if (path === '/api/rooms' && method === 'GET') {
      var vis = db.rooms.filter(function (r) {
        return r.status === 'live' || (r.owner_id === db.meId);
      });
      return Promise.resolve(reply(200, {
        ok: true,
        channels: vis.filter(function (r) { return r.kind === 'channel'; }),
        groups: vis.filter(function (r) { return r.kind === 'group'; }),
        pending: db.rooms.filter(function (r) { return r.status === 'pending' && r.owner_id === db.meId; })
      }));
    }
    if (path === '/api/rooms' && method === 'POST') {
      var rn = String(data.name || '').trim().slice(0, 60);
      if (!rn) return Promise.resolve(reply(400, { ok: false, error: 'Name required' }));
      var isGroup = data.kind === 'group';
      var room = {
        id: (isGroup ? 'gr-' : 'ch-') + Date.now().toString(36),
        kind: isGroup ? 'group' : 'channel',
        name: rn, slug: '', owner_id: db.meId,
        status: isGroup ? 'live' : 'pending',
        created_at: Date.now()
      };
      db.rooms.push(room);
      db.roomMessages[room.id] = [];
      persist();
      return Promise.resolve(reply(200, { ok: true, room: room, pending: room.status === 'pending' }));
    }
    if (path === '/api/rooms/leave' || path === '/api/rooms/delete') {
      var rr = db.rooms.filter(function (r) { return r.id === data.room; })[0];
      if (!rr) return Promise.resolve(reply(404, { ok: false, error: 'Room not found' }));
      if (path.indexOf('leave') >= 0) {
        if (!rr.owner_id) return Promise.resolve(reply(400, { ok: false, error: 'Default channel' }));
        db.rooms = db.rooms.filter(function (r) { return r.id !== rr.id; });
        persist();
        return Promise.resolve(reply(200, { ok: true }));
      }
      if (rr.owner_id !== db.meId) return Promise.resolve(reply(403, { ok: false, error: 'Not your room' }));
      db.rooms = db.rooms.filter(function (r) { return r.id !== rr.id; });
      delete db.roomMessages[rr.id];
      persist();
      return Promise.resolve(reply(200, { ok: true }));
    }
    if (path === '/api/rooms/messages') {
      var rid = query.room || '';
      if (!rid) return Promise.resolve(reply(400, { ok: false, error: 'Missing room' }));
      var rgate = db.rooms.filter(function (r) { return r.id === rid; })[0];
      if (rgate && rgate.banned && method !== 'POST') {
        return Promise.resolve(reply(200, { ok: true, banned: true, messages: [], room: { id: rid, name: rgate.name, kind: rgate.kind } }));
      }
      if (rgate && rgate.banned) return Promise.resolve(reply(403, { ok: false, error: 'Room banned' }));
      if (method === 'POST') {
        var txt = String(data.content || '').trim().slice(0, 2000);
        if (!txt) return Promise.resolve(reply(400, { ok: false, error: 'Empty message' }));
        var meU = me();
        var rm = {
          id: nextId('rm'), user_id: meU.id, username: meU.username, display_name: meU.display_name,
          picture: meU.picture || '', name_color: meU.name_color || '', avatar_frame: meU.avatar_frame || '',
          content: txt, created_at: Date.now(), reply_to: data.reply_to || '', reactions: []
        };
        (db.roomMessages[rid] = db.roomMessages[rid] || []).push(rm);
        persist();
        return Promise.resolve(reply(200, { ok: true, message: rm }));
      }
      var list = (db.roomMessages[rid] || []).map(function (m) {
        var u = findUser(m.user_id) || {};
        return Object.assign({}, m, {
          username: m.username || u.username || '',
          display_name: m.display_name || u.display_name || u.username || '',
          picture: m.picture || u.picture || '',
          name_color: m.name_color || u.name_color || '',
          avatar_frame: m.avatar_frame || u.avatar_frame || '',
          reactions: db.reactions.filter(function (x) { return x.messageId === m.id; })
            .reduce(function (acc, x) {
              var hit = acc.filter(function (a) { return a.emoji === x.emoji; })[0];
              if (hit) { hit.count++; hit.users.push(x.userId); }
              else acc.push({ emoji: x.emoji, count: 1, users: [x.userId] });
              return acc;
            }, [])
        });
      });
      return Promise.resolve(reply(200, { ok: true, messages: list }));
    }
    if (path === '/api/rooms/members') {
      var mRoomId = query.room || 'general';
      var mRoom = db.rooms.filter(function (r) { return r.id === mRoomId; })[0];
      var allowed = null;
      if (mRoom && mRoom.kind === 'group' && mRoom.members) allowed = mRoom.members;
      var members = db.users.filter(function (u) {
        return !allowed || allowed.indexOf(u.id) >= 0;
      }).map(function (u) {
        return { id: u.id, username: u.username, display_name: u.display_name, picture: u.picture || '',
                 role: u.role, verified: !!u.verified, points: Number(u.points || 0),
                 name_color: u.name_color || '', avatar_frame: u.avatar_frame || '' };
      });
      return Promise.resolve(reply(200, {
        ok: true,
        members: members,
        followers: members.length,
        kind: mRoom ? mRoom.kind : 'channel',
        name: mRoom ? mRoom.name : '',
        owner_id: mRoom ? (mRoom.owner_id || '') : '',
        banned: !!(mRoom && mRoom.banned),
        can_manage: !!(mRoom && mRoom.owner_id && mRoom.owner_id === db.meId)
      }));
    }
    if (path === '/api/rooms/update' && method === 'POST') {
      var uRoom = db.rooms.filter(function (r) { return r.id === data.room; })[0];
      if (!uRoom) return Promise.resolve(reply(404, { ok: false, error: 'Room not found' }));
      if (uRoom.owner_id !== db.meId) return Promise.resolve(reply(403, { ok: false, error: 'Not your room' }));
      if (uRoom.banned) return Promise.resolve(reply(403, { ok: false, error: 'Room banned' }));
      if (typeof data.name === 'string' && data.name.trim()) uRoom.name = data.name.trim().slice(0, 60);
      if (typeof data.picture === 'string') uRoom.picture = data.picture;
      persist();
      return Promise.resolve(reply(200, { ok: true, room: uRoom }));
    }
    if (path === '/api/rooms/member' && method === 'POST') {
      var kRoom = db.rooms.filter(function (r) { return r.id === data.room; })[0];
      if (!kRoom) return Promise.resolve(reply(404, { ok: false, error: 'Room not found' }));
      if (kRoom.owner_id !== db.meId) return Promise.resolve(reply(403, { ok: false, error: 'Not your room' }));
      if (kRoom.banned) return Promise.resolve(reply(403, { ok: false, error: 'Room banned' }));
      kRoom.members = kRoom.members || ['u-me'];
      if (data.action === 'kick') {
        if (kRoom.kind === 'channel') return Promise.resolve(reply(403, { ok: false, error: 'مالك القناة ميقدرش يطرد متابع' }));
        kRoom.members = kRoom.members.filter(function (id) { return id !== data.user; });
        persist();
        return Promise.resolve(reply(200, { ok: true, kicked: data.user }));
      }
      if (kRoom.members.indexOf(data.user) < 0) kRoom.members.push(data.user);
      persist();
      return Promise.resolve(reply(200, { ok: true, added: data.user }));
    }
    if (path === '/api/reactions' && method === 'POST') {
      var mid = data.messageId, em = String(data.emoji || '').slice(0, 8);
      if (!mid || !em) return Promise.resolve(reply(400, { ok: false, error: 'Missing fields' }));
      var idx = -1;
      db.reactions.forEach(function (r, i) {
        if (r.messageId === mid && r.userId === db.meId && r.emoji === em) idx = i;
      });
      if (idx >= 0) { db.reactions.splice(idx, 1); persist(); return Promise.resolve(reply(200, { ok: true, active: false })); }
      db.reactions.push({ messageId: mid, roomId: data.roomId || '', userId: db.meId, emoji: em, created_at: Date.now() });
      persist();
      return Promise.resolve(reply(200, { ok: true, active: true }));
    }
    if (path === '/api/admin/rooms') {
      if (method === 'GET' && query.all === '1') {
        var allRooms = db.rooms.filter(function (r) { return r.status !== 'rejected'; }).map(function (r) {
          var o = findUser(r.owner_id) || {};
          return Object.assign({}, r, { username: o.username || '', display_name: o.display_name || '' });
        });
        return Promise.resolve(reply(200, { ok: true, rooms: allRooms }));
      }
      if (method === 'GET') {
        var pend = db.rooms.filter(function (r) { return r.status === 'pending'; }).map(function (r) {
          var o = findUser(r.owner_id) || {};
          return Object.assign({}, r, { username: o.username || '', display_name: o.display_name || '' });
        });
        return Promise.resolve(reply(200, { ok: true, rooms: pend }));
      }
      var target = db.rooms.filter(function (r) { return r.id === data.roomId; })[0];
      if (!target) return Promise.resolve(reply(404, { ok: false, error: 'Room not found' }));
      if (data.action === 'ban') target.banned = true;
      else if (data.action === 'unban') target.banned = false;
      else target.status = data.action === 'approve' ? 'live' : 'rejected';
      if (target.owner_id) notify(target.owner_id, 'channel_' + (data.action || target.status), 'قناتك', target.name);
      persist();
      return Promise.resolve(reply(200, { ok: true }));
    }

    /* ---- realtime token (unused: Ably is stubbed) ---- */
    if (path === '/api/ably-token') {
      return Promise.resolve(reply(200, { ok: false, error: 'demo mode' }));
    }

    /* ---- check in ---- */
    if (path === '/api/checkin' && method === 'POST') {
      var u2 = me();
      var today = new Date().toISOString().slice(0, 10);
      var last = u2.last_checkin ? new Date(u2.last_checkin).toISOString().slice(0, 10) : '';
      if (last === today) return Promise.resolve(reply(400, { ok: false, error: 'سجلت حضورك النهاردة بالفعل' }));
      u2.streak = Number(u2.streak || 0) + 1;
      u2.last_checkin = Date.now();
      u2.points = Number(u2.points || 0) + 10;
      persist();
      return Promise.resolve(reply(200, { ok: true, streak: u2.streak, reward: 10, new_points: u2.points }));
    }

    /* ---- store ---- */
    if (path === '/api/store/buy' && method === 'POST') {
      var u3 = me();
      var price = Number(data.price || 0);
      if (Number(u3.points || 0) < price) return Promise.resolve(reply(400, { ok: false, error: 'رصيدك مش كفاية' }));
      var owned = [];
      try { owned = JSON.parse(u3.owned_items || '[]'); } catch (e) { owned = []; }
      if (owned.indexOf(data.itemId) < 0) owned.push(data.itemId);
      u3.owned_items = JSON.stringify(owned);
      u3.points = Number(u3.points || 0) - price;
      if (data.itemType === 'name') u3.name_color = data.itemId; else u3.avatar_frame = data.itemId;
      persist();
      return Promise.resolve(reply(200, { ok: true, new_points: u3.points, owned_items: owned, equipped: data.itemId }));
    }
    if (path === '/api/store/equip' && method === 'POST') {
      var u4 = me();
      if (data.itemType === 'name') u4.name_color = data.itemId || ''; else u4.avatar_frame = data.itemId || '';
      persist();
      return Promise.resolve(reply(200, { ok: true }));
    }

    /* ---- support tickets ---- */
    if (path === '/api/support/ticket' && method === 'GET') {
      return Promise.resolve(reply(200, { ok: true, tickets: db.tickets }));
    }
    if (path === '/api/support/ticket' && method === 'POST') {
      var id = nextId('T');
      db.tickets.unshift({
        id: id, type: data.type || 'message', status: 'pending',
        content: String(data.content || ''), reply: '', created_at: Date.now()
      });
      notify(db.meId, 'ticket_created', 'تذكرة جديدة', (db.bot.auto.ticket_created || '').replace('{id}', id));
      persist();
      return Promise.resolve(reply(200, { ok: true, ticket_id: id }));
    }

    /* ---- admin ---- */
    if (path === '/api/admin/users' && method === 'GET') {
      var rows = db.users.map(function (u) {
        return {
          id: u.id, username: u.username, display_name: u.display_name, email: u.email || '',
          picture: u.picture || '', role: u.role, verified: !!u.verified, banned: !!u.banned,
          muted: !!u.muted, points: Number(u.points || 0),
          created_at: Number(u.created_at || NOW), last_seen: Number(u.last_seen || NOW)
        };
      });
      return Promise.resolve(reply(200, { ok: true, users: rows, stats: {
        users: rows.length,
        messages: db.messages.length,
        admins: rows.filter(function (r) { return r.role === 'admin' || r.role === 'owner'; }).length,
        banned: rows.filter(function (r) { return r.banned; }).length,
        verified: rows.filter(function (r) { return r.verified; }).length,
        deletedMessages: db.messages.filter(function (m3) { return m3.is_deleted; }).length,
        chatOpen: !!db.chatOpen
      } }));
    }
    if (path === '/api/admin/messages' && method === 'GET') {
      var feed = db.messages.slice().reverse().map(function (m4) {
        var u5 = findUser(m4.user_id);
        return {
          id: m4.id, username: m4.username, display_name: m4.display_name,
          picture: (u5 && u5.picture) || '', content: m4.content, created_at: m4.created_at,
          is_deleted: !!m4.is_deleted, deleted_by: m4.deleted_by || ''
        };
      });
      return Promise.resolve(reply(200, { ok: true, messages: feed }));
    }
    if (path === '/api/admin/messages' && method === 'POST') {
      if (data.action === 'toggle_chat') {
        db.chatOpen = !db.chatOpen;
        persist();
        emit('majlis-settings', 'chat-toggle', { chatOpen: db.chatOpen });
        return Promise.resolve(reply(200, { ok: true, chatOpen: db.chatOpen }));
      }
      if (data.action === 'clear_deleted') {
        db.messages = db.messages.filter(function (m5) { return !m5.is_deleted; });
        persist();
        return Promise.resolve(reply(200, { ok: true }));
      }
      return Promise.resolve(reply(200, { ok: true }));
    }
    if (path === '/api/admin/action' && method === 'POST') {
      var target = findUser(data.userId);
      if (!target) return Promise.resolve(reply(404, { ok: false, error: 'User not found' }));
      var action = data.action;
      if (action === 'ban') {
        target.banned = !!data.value;
        emit('user-' + target.id, 'account-update', { type: 'banned' });
      } else if (action === 'mute') {
        target.muted = !!data.value;
        emit('user-' + target.id, 'account-update', { type: 'muted', value: !!data.value });
      } else if (action === 'verify') {
        target.verified = !!data.value;
        if (target.verified) notify(target.id, 'verified', 'تم التوثيق', db.bot.auto.verified || 'تم توثيق حسابك ✅');
      } else if (action === 'role') {
        target.role = data.value === 'admin' ? 'admin' : 'user';
        emit('user-' + target.id, 'account-update', { type: 'role', value: target.role });
      } else if (action === 'add_points') {
        var amount = Math.floor(Number(data.value || 0));
        if (!amount || amount < 1) return Promise.resolve(reply(400, { ok: false, error: 'Invalid amount' }));
        target.points = Number(target.points || 0) + amount;
        notify(target.id, 'points_added', 'تم استلام هدية من الإدارة', '+' + amount + ' نقطة');
        emit('user-' + target.id, 'account-update', { type: 'points_added', value: amount });
      }
      persist();
      return Promise.resolve(reply(200, { ok: true }));
    }

    /* anything else the app asks for: keep it alive, but say so */
    if (window.console) console.warn('[demo] unhandled api call:', method, path);
    return Promise.resolve(reply(200, { ok: true }));
  };

  /* ------------------------------------------------- a little life in the room */

  var LINES = [
    'تمام، متفقين كده.',
    'أنا معاك في النقطة دي.',
    'خلينا نراجعها بكرة الصبح.',
    'شكراً على التحديث 🙏',
    'وصلني، هبص عليه وأرد.',
    'فكرة حلوة، نجربها.'
  ];

  function scheduleReply(sent) {
    var others = db.users.filter(function (u) {
      return u.id !== db.meId && !u.banned && u.id !== 'u-khaled';
    });
    if (!others.length) return;
    var who = others[Math.floor(Math.random() * others.length)];

    setTimeout(function () {
      emit('majlis-chat', 'typing-start', { user_id: who.id, display_name: who.display_name });
    }, 900);

    setTimeout(function () {
      emit('majlis-chat', 'typing-stop', { user_id: who.id });
      var m = {
        id: nextId('m'),
        user_id: who.id,
        username: who.username,
        display_name: who.display_name,
        picture: who.picture || '',
        name_color: who.name_color || '',
        avatar_frame: who.avatar_frame || '',
        content: LINES[Math.floor(Math.random() * LINES.length)],
        created_at: Date.now(),
        is_deleted: false,
        deleted_by: ''
      };
      if (sent && Math.random() < 0.5) m.reply_to = sent.id;
      db.messages.push(m);
      persist();
      emit('majlis-chat', 'new-message', m);
    }, 3200);
  }

  /* ------------------------------------------------------- turnstile bypass */

  function bypassTurnstile() {
    var box = document.querySelector('.cf-turnstile');
    if (box) box.style.display = 'none';
    if (typeof window.onTurnstileSuccess === 'function') {
      try { window.onTurnstileSuccess('demo'); } catch (e) {}
    }
    var btn = document.getElementById('submitBtn');
    if (btn) btn.disabled = false;
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bypassTurnstile);
  } else {
    bypassTurnstile();
  }
  setTimeout(bypassTurnstile, 800);

  /* demo notice, once per tab */
  try {
    if (!sessionStorage.getItem('majlis_demo_notice')) {
      sessionStorage.setItem('majlis_demo_notice', '1');
      if (window.console) console.info('[demo] fake backend active. login: any email + password "proot", or test@test');
    }
  } catch (e) {}
})();
