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

function showBlocked() {
  const panel = document.querySelector('.auth-panel');
  const divider = document.querySelector('.divider');
  const view = document.getElementById('blockedView');
  if (panel) panel.classList.add('hidden');
  if (divider) divider.classList.add('hidden');
  if (view) view.classList.remove('hidden');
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
    'auth_failed': 'Google verification failed',
    'no_code': 'No verification code',
    'banned': 'Your account is banned',
    'invalid_state': 'Invalid session, try again',
    'token_exchange': 'Token exchange failed',
    'verify_failed': 'Google identity verification failed',
    'internal': 'Server error',
  }[errParam] || 'Error, try again';
  if (errParam === 'banned') showBlocked();
  else setNote(`[${errParam}] ${errMsg}`);
  history.replaceState({}, '', '/');
}

/* التحقق من التوكن بدل redirect أعمى */
(async () => {
  const existingToken = localStorage.getItem('majlis_token');
  if (!existingToken) return;

  try {
    const r = await fetch('/api/users/me', {
      headers: { Authorization: 'Bearer ' + existingToken },
    });
    if (r.ok) {
      window.location.replace('/chat');
      return;
    }
  } catch (e) {}

  localStorage.removeItem('majlis_token');
  localStorage.removeItem('majlis_user');
})();

loginForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  setNote('');

  const fd = new FormData(loginForm);
  const email = fd.get('email').trim().toLowerCase();
  const password = fd.get('password');

  if (!email || !password) {
    setNote('Fill all fields');
    return;
  }

  if (!turnstileToken) {
    setNote('الرجاء إكمال التحقق الأمني (Cloudflare)');
    return;
  }

  const btn = loginForm.querySelector('button[type=submit]');
  btn.disabled = true;
  setNote('Logging in...', true);

  fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, turnstileToken }),
  })
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.ok) throw new Error(data.error || 'Login failed');
      return data;
    })
    .then((data) => {
      localStorage.setItem('majlis_token', data.token);
      localStorage.setItem('majlis_user', JSON.stringify(data.user));
      setNote('Success, entering...', true);
      toast('Welcome', 'ok');
      setTimeout(() => { window.location.replace('/chat'); }, 400);
    })
    .catch((err) => {
      btn.disabled = false;
      if (/banned/i.test(err.message || '')) { showBlocked(); return; }
      setNote(err.message || 'Invalid credentials');
    });
});

googleBtn?.addEventListener('click', async () => {
  if (!turnstileToken) {
    setNote('الرجاء إكمال التحقق الأمني (Cloudflare)');
    return;
  }

  setNote('');
  googleBtn.disabled = true;
  setNote('Redirecting to Google...', true);
  
  try {
    const res = await fetch('/api/auth/google-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstileToken })
    });
    
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'فشل التحقق');
    
    window.location.href = data.url;
  } catch (err) {
    googleBtn.disabled = false;
    setNote(err.message, false);
  }
});
