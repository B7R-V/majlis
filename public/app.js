const $ = (s, el = document) => el.querySelector(s);

const GOOGLE_CLIENT_ID = '393908874878-qs6dk9om0p5nveuf1d9vrb86mj11nugk.apps.googleusercontent.com';

const themeToggle = $('#themeToggle');
const googleBtn = $('#googleBtn');
const loginForm = $('#loginForm');
const authNote = $('#authNote');
const toastEl = $('#toast');

let toastTimer;
function toast(msg, type = '') {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + type;
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
}

function setNote(msg, ok = false) {
  if (!authNote) return;
  authNote.textContent = msg;
  authNote.classList.toggle('ok', ok);
}

const savedTheme = localStorage.getItem('majlis_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);

themeToggle?.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('majlis_theme', next);
});

if (localStorage.getItem('majlis_token')) {
  window.location.href = '/chat.html';
}

loginForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  setNote('');

  const fd = new FormData(loginForm);
  const username = fd.get('username').trim();
  const password = fd.get('password');

  if (!username || !password) {
    setNote('املأ الحقول كلها');
    return;
  }

  const btn = loginForm.querySelector('button[type=submit]');
  btn.disabled = true;
  setNote('جاري الدخول...', true);

  fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.ok) throw new Error(data.error || 'فشل الدخول');
      return data;
    })
    .then((data) => {
      localStorage.setItem('majlis_token', data.token);
      localStorage.setItem('majlis_user', JSON.stringify(data.user));
      setNote('تمام، جاري الدخول...', true);
      toast('أهلاً بيك', 'ok');
      setTimeout(() => { window.location.href = '/chat.html'; }, 400);
    })
    .catch((err) => {
      btn.disabled = false;
      setNote(err.message || 'اسم أو كلمة سر غلط');
    });
});

let googleReady = false;

function initGoogle() {
  if (!window.google?.accounts?.id) {
    setTimeout(initGoogle, 100);
    return;
  }
  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: handleGoogleCredential,
    auto_select: false,
    cancel_on_tap_outside: true,
    use_fedcm_for_prompt: false,
  });
  googleReady = true;
}

function handleGoogleCredential(response) {
  setNote('جاري التحقق...');
  googleBtn.disabled = true;

  fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: response.credential }),
  })
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.ok) throw new Error(data.error || 'فشل الدخول');
      return data;
    })
    .then((data) => {
      localStorage.setItem('majlis_token', data.token);
      localStorage.setItem('majlis_user', JSON.stringify(data.user));
      setNote('تمام، جاري الدخول...', true);
      toast('أهلاً بيك', 'ok');
      setTimeout(() => { window.location.href = '/chat.html'; }, 400);
    })
    .catch((err) => {
      googleBtn.disabled = false;
      setNote(err.message || 'حصل خطأ، جرب تاني');
    });
}

googleBtn?.addEventListener('click', () => {
  if (!googleReady) {
    setNote('جاري تحميل Google...');
    return;
  }
  setNote('');

  google.accounts.id.prompt((n) => {
    if (n.isNotDisplayed()) {
      const r = n.getNotDisplayedReason();
      if (r === 'opt_out_or_no_session' || r === 'suppressed_by_user') {
        setNote('سجل دخول Google من المتصفح أول');
      } else if (r === 'browser_not_supported' || r === 'secure_context_required') {
        setNote('المتصفح مش مدعوم');
      } else if (r === 'unregistered_origin') {
        setNote('النطاق مش مسجل في Google Console');
      } else {
        setNote('جرب تدوس تاني');
      }
    }
    if (n.isSkippedMoment() && n.getSkippedReason() === 'user_cancel') {
      setNote('');
    }
  });
});

initGoogle();
