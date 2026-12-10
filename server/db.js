import pg from 'pg';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env or set it in the environment.');
  process.exit(1);
}

// Return DATE columns as plain 'YYYY-MM-DD' strings instead of timezone-shifted Date objects.
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  // Serverless functions keep few connections; managed hosts close idle ones.
  max: Number(process.env.PG_POOL_MAX) || 5,
  idleTimeoutMillis: 10_000,
});

export const LIST_COLORS = ['moss', 'robin', 'twig', 'berry', 'plum', 'slate'];

let ready;
// Creates and migrates the schema once per process; safe to call on every request.
export function initDb() {
  ready ??= pool
    .query(
      `
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lists (
      id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS lists_user_idx ON lists(user_id);
    CREATE TABLE IF NOT EXISTS items (
      id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      list_id    INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      text       TEXT NOT NULL,
      done       BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS items_list_idx ON items(list_id);

    ALTER TABLE lists ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT 'moss';
    ALTER TABLE items ADD COLUMN IF NOT EXISTS due_date DATE;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS important BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
  `,
    )
    .catch((err) => {
      ready = undefined;
      throw err;
    });
  return ready;
}
