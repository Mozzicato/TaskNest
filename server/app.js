import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { apiRouter } from './api.js';
import { authRouter, loadUser, requireUser } from './auth.js';
import { initDb } from './db.js';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(rootDir, 'public');
const isProd = process.env.NODE_ENV === 'production';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

if (isProd) {
  app.use((req, res, next) => {
    if (req.headers['x-forwarded-proto'] === 'http') return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    next();
  });
}

app.use(helmet());
// Make sure the schema exists before any request touches the database (runs once per instance).
app.use((_req, _res, next) => initDb().then(() => next(), next));
app.use(cookieParser());
app.use(express.json({ limit: '10kb' }));
app.use(loadUser);

// Request bodies must be JSON, which cross-site forms cannot send. Body-less requests
// (logout, deletes) carry Content-Length: 0 and must not be rejected.
app.use('/api', (req, res, next) => {
  const hasBody = Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'] !== undefined;
  if (hasBody && !req.is('json')) {
    return res.status(415).json({ error: 'Content-Type must be application/json.' });
  }
  res.set('Cache-Control', 'no-store');
  next();
});

app.use('/api/auth', authRouter);
app.use('/api', requireUser, apiRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// The app shell is only served to signed-in users; everyone else is sent to /login.
app.get('/', (req, res) => {
  if (!req.user) return res.redirect('/login');
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(rootDir, 'views', 'app.html'));
});
for (const page of ['login', 'signup']) {
  app.get(`/${page}`, (req, res) => {
    if (req.user) return res.redirect('/');
    res.sendFile(path.join(publicDir, `${page}.html`));
  });
}

app.use(express.static(publicDir, { index: false, extensions: [] }));

app.use((req, res) => res.redirect(req.user ? '/' : '/login'));

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
