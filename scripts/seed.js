import bcrypt from 'bcryptjs';
import { initDb, pool } from '../server/db.js';

const email = (process.env.SEED_EMAIL || 'judge@tasknest.app').toLowerCase();
const password = process.env.SEED_PASSWORD;
if (!password || password.length < 8) {
  console.error('Set SEED_PASSWORD (at least 8 characters) and optionally SEED_EMAIL to create the demo account.');
  process.exit(1);
}

// Due dates are relative to the day the seed runs, so there is always something overdue, due today and upcoming.
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// [text, done, dueOffsetInDays | null, important]
const lists = [
  ['Groceries', 'robin', [
    ['Oat milk', false, 0, false],
    ['Sourdough bread', true, null, false],
    ['Tomatoes and basil', false, null, false],
    ['Coffee beans', true, null, true],
    ['Olive oil', false, 2, false],
  ]],
  ['Work', 'moss', [
    ['Send the Q4 report to Ama', false, -1, true],
    ['Prepare Monday stand-up notes', false, 3, false],
    ['Reply to client emails', true, null, false],
    ['Submit expense report', false, 0, true],
    ['Book a room for the design review', false, 9, false],
  ]],
  ['Weekend plans', 'twig', [
    ['Book a dinner table for Saturday', true, null, false],
    ['Go for a long run', false, 4, false],
    ['Call grandma', false, null, true],
  ]],
];

await initDb();
const hash = await bcrypt.hash(password, 12);
const { rows } = await pool.query(
  `INSERT INTO users (email, password_hash) VALUES ($1, $2)
   ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
  [email, hash],
);
const userId = rows[0].id;

// Rebuild the demo data so re-running the script always gives the same starting point.
await pool.query('DELETE FROM lists WHERE user_id = $1', [userId]);
for (const [name, color, items] of lists) {
  const { rows: l } = await pool.query('INSERT INTO lists (user_id, name, color) VALUES ($1, $2, $3) RETURNING id', [
    userId,
    name,
    color,
  ]);
  let position = 0;
  for (const [text, done, due, important] of items) {
    await pool.query(
      'INSERT INTO items (list_id, text, done, due_date, important, position) VALUES ($1, $2, $3, $4, $5, $6)',
      [l[0].id, text, done, due === null ? null : day(due), important, ++position],
    );
  }
}
console.log(`Seeded ${email} with ${lists.length} lists.`);
await pool.end();
