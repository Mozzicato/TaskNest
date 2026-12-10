const form = document.getElementById('auth-form');
const errorBox = document.getElementById('form-error');
const button = form.querySelector('button[type="submit"]');
const isSignup = form.dataset.endpoint.endsWith('/signup');
const buttonLabel = button.textContent;

function showError(message, field) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  form.querySelectorAll('.input').forEach((i) => i.removeAttribute('aria-invalid'));
  if (field) {
    form[field].setAttribute('aria-invalid', 'true');
    form[field].focus();
  }
}

form.querySelector('.reveal').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const show = form.password.type === 'password';
  form.password.type = show ? 'text' : 'password';
  btn.textContent = show ? 'Hide' : 'Show';
  btn.setAttribute('aria-pressed', String(show));
  btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
});

if (isSignup) {
  const meter = document.getElementById('strength');
  const hint = document.getElementById('pw-hint');
  form.password.addEventListener('input', () => {
    const p = form.password.value;
    let score = 0;
    if (p.length >= 8) score = 1;
    if (p.length >= 12 || (p.length >= 8 && /\d/.test(p) && /[a-z]/i.test(p))) score = 2;
    if (p.length >= 12 && /\d/.test(p) && /[^a-z0-9]/i.test(p)) score = 3;
    meter.dataset.score = p ? String(score) : '';
    hint.textContent = !p
      ? 'At least 8 characters.'
      : p.length < 8
        ? `${8 - p.length} more ${8 - p.length === 1 ? 'character' : 'characters'} needed.`
        : ['', 'Long enough. Adding numbers or more length makes it stronger.', 'Good password.', 'Strong password.'][score];
  });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  const email = form.email.value.trim();
  const password = form.password.value;

  if (!email && !password) return showError('Enter your email and password.', 'email');
  if (!email) return showError('Enter your email.', 'email');
  if (!password) return showError('Enter your password.', 'password');
  if (isSignup && password.length < 8) return showError('Password must be at least 8 characters.', 'password');

  button.disabled = true;
  button.textContent = isSignup ? 'Creating account…' : 'Logging in…';
  try {
    const res = await fetch(form.dataset.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const field = res.status === 401 ? 'password' : /email/i.test(data.error || '') ? 'email' : undefined;
      return showError(data.error || 'That did not work. Try again in a moment.', field);
    }
    location.href = '/';
  } catch {
    showError('Could not reach Task Nest. Check your connection and try again.');
  } finally {
    button.disabled = false;
    button.textContent = buttonLabel;
  }
});
