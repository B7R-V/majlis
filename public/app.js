const $ = (s, el = document) => el.querySelector(s);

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

const urlParams = new URLSearchParams(location.search);
const errParam = urlParams.get('error');
if (errParam) {
  const errMsg = {
    'auth_failed': 'فشل التحقق من Google',
    'no_code': 'مفيش كود تحقق',
    'banned': 'حسابك محظور',
    'invalid_state': 'جلسة غلط، جرب تاني',
    'token_exchange': 'فشل تبادل التوكن مع Google',
    'verify_failed': 'فشل التحقق من هوية Google',
    'internal': 'خطأ داخلي في السيرفر',
  }[errParam] || 'حصل خطأ، جرب تاني';
  setNote(`[${errParam}] ${errMsg}`);
  history.replaceState({}, '', '/');
}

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
      setNote('جاري الدخول....', true);
      toast('أهلاً بيك', 'ok');
      setTimeout(() => { window.location.href = '/chat.html'; }, 400);
    })
    .catch((err) => {
      btn.disabled = false;
      setNote(err.message || 'اسم أو كلمة سر غلط');
    });
});

googleBtn?.addEventListener('click', () => {
  setNote('');
  googleBtn.disabled = true;
  setNote('جاري التوجيه', true);
  window.location.href = '/api/auth/google-start';
});
