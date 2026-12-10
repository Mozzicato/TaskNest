import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from './db.js';

const SESSION_DAYS = 7;
const COOKIE = 'sid';
const isProd = process.env.NODE_ENV === 'production';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Compared against when the email is unknown so response timing does not reveal accounts.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await pool.query('DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()', [userId]);
  await pool.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
    hashToken(token),
    userId,
    expires,
  ]);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    expires,
    path: '/',
  });
}

export async function loadUser(req, _res, next) {
  try {
    const token = req.cookies?.[COOKIE];
    if (token) {
      const { rows } = await pool.query(
        `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hashToken(token)],
      );
      req.user = rows[0] || null;
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  next();
}

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: () => (process.env.NODE_ENV === 'test' ? 10000 : 30),
  // Only failed attempts count, so people sharing one network are not locked out by normal use.
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in a few minutes.' },
});

function readCredentials(body) {
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');
  return { email, password };
}

export const authRouter = Router();

authRouter.post('/signup', limiter, async (req, res, next) => {
  try {
    const { email, password } = readCredentials(req.body);
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
    if (!EMAIL_RE.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    if (password.length > 72) return res.status(400).json({ error: 'Password must be 72 characters or fewer.' });

    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash) VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING RETURNING id, email`,
      [email, hash],
    );
    if (!rows[0]) return res.status(409).json({ error: 'An account with this email already exists.' });
    await startSession(res, rows[0].id);
    res.status(201).json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', limiter, async (req, res, next) => {
  try {
    const { email, password } = readCredentials(req.body);
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    const { rows } = await pool.query('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
    const user = rows[0];
    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) return res.status(401).json({ error: 'Incorrect email or password.' });

    await startSession(res, user.id);
    res.json({ user: { id: user.id, email: user.email } });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[COOKIE];
    if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not logged in.' });
  res.json({ user: req.user });
});
