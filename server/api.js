import { Router } from 'express';
import { LIST_COLORS, pool } from './db.js';

export const apiRouter = Router();

const MAX_NAME = 100;
const MAX_TEXT = 500;
const MAX_REORDER = 1000;

const cleanString = (v, max) => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s && s.length <= max ? s : null;
};

const parseId = (v) => (typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : null);

// 'YYYY-MM-DD' that is a real calendar date, or null.
const parseDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
};

const bad = (res, error) => res.status(400).json({ error });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

const ITEM_COLS = 'i.id, i.list_id, i.text, i.done, i.due_date, i.important, i.position';

// Every query below is scoped by the session user's id; foreign ids look like missing rows.
async function ownedList(userId, listId) {
  if (listId === null) return undefined;
  const { rows } = await pool.query('SELECT id FROM lists WHERE id = $1 AND user_id = $2', [listId, userId]);
  return rows[0];
}

/* Lists */

apiRouter.get(
  '/lists',
  wrap(async (req, res) => {
    const today = parseDate(req.query.today);
    const { rows: lists } = await pool.query(
      `SELECT l.id, l.name, l.color,
              COUNT(i.id) FILTER (WHERE NOT i.done)::int AS open_count,
              COUNT(i.id)::int AS total_count
       FROM lists l LEFT JOIN items i ON i.list_id = l.id
       WHERE l.user_id = $1 GROUP BY l.id ORDER BY l.created_at, l.id`,
      [req.user.id],
    );
    let views;
    if (today) {
      const { rows } = await pool.query(
        `SELECT COUNT(*) FILTER (WHERE i.due_date <= $2)::int AS today,
                COUNT(*) FILTER (WHERE i.due_date IS NOT NULL)::int AS scheduled,
                COUNT(*) FILTER (WHERE i.important)::int AS important
         FROM items i JOIN lists l ON l.id = i.list_id
         WHERE l.user_id = $1 AND NOT i.done`,
        [req.user.id, today],
      );
      views = rows[0];
    }
    res.json({ lists, views });
  }),
);

apiRouter.post(
  '/lists',
  wrap(async (req, res) => {
    const name = cleanString(req.body?.name, MAX_NAME);
    if (!name) return bad(res, `List name is required (max ${MAX_NAME} characters).`);
    let color = req.body?.color;
    if (color !== undefined && !LIST_COLORS.includes(color)) return bad(res, 'Unknown list colour.');
    if (color === undefined) {
      const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM lists WHERE user_id = $1', [req.user.id]);
      color = LIST_COLORS[rows[0].n % LIST_COLORS.length];
    }
    const { rows } = await pool.query(
      'INSERT INTO lists (user_id, name, color) VALUES ($1, $2, $3) RETURNING id, name, color',
      [req.user.id, name, color],
    );
    res.status(201).json({ list: { ...rows[0], open_count: 0, total_count: 0 } });
  }),
);

apiRouter.patch(
  '/lists/:id',
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const { name: rawName, color } = req.body ?? {};
    const name = rawName === undefined ? null : cleanString(rawName, MAX_NAME);
    if (rawName !== undefined && !name) return bad(res, `List name is required (max ${MAX_NAME} characters).`);
    if (color !== undefined && !LIST_COLORS.includes(color)) return bad(res, 'Unknown list colour.');
    if (rawName === undefined && color === undefined) return bad(res, 'Nothing to update.');
    const { rows } = await pool.query(
      `UPDATE lists SET name = COALESCE($1, name), color = COALESCE($2, color)
       WHERE id = $3 AND user_id = $4 RETURNING id, name, color`,
      [name, color ?? null, id, req.user.id],
    );
    if (!rows[0]) return res.status(404).json({ error: 'List not found.' });
    res.json({ list: rows[0] });
  }),
);

apiRouter.delete(
  '/lists/:id',
  wrap(async (req, res) => {
    const { rowCount } = await pool.query('DELETE FROM lists WHERE id = $1 AND user_id = $2', [
      parseId(req.params.id),
      req.user.id,
    ]);
    if (!rowCount) return res.status(404).json({ error: 'List not found.' });
    res.json({ ok: true });
  }),
);

/* Items in a list */

apiRouter.get(
  '/lists/:id/items',
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    if (!(await ownedList(req.user.id, id))) return res.status(404).json({ error: 'List not found.' });
    const { rows } = await pool.query(
      `SELECT ${ITEM_COLS} FROM items i WHERE i.list_id = $1 ORDER BY i.position, i.id`,
      [id],
    );
    res.json({ items: rows });
  }),
);

// Reads and validates the optional item fields shared by create and update.
function readItemFields(body, { requireText }) {
  const out = {};
  if (body.text !== undefined || requireText) {
    out.text = cleanString(body.text, MAX_TEXT);
    if (!out.text) return { error: `Item text is required (max ${MAX_TEXT} characters).` };
  }
  if (body.due_date !== undefined) {
    out.due_date = body.due_date === null || body.due_date === '' ? null : parseDate(body.due_date);
    if (out.due_date === null && body.due_date) return { error: 'Due date must be a valid date.' };
  }
  for (const key of ['important', 'done']) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') return { error: `Invalid value for ${key}.` };
      out[key] = body[key];
    }
  }
  return { fields: out };
}

apiRouter.post(
  '/lists/:id/items',
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const { fields, error } = readItemFields(req.body ?? {}, { requireText: true });
    if (error) return bad(res, error);
    if (!(await ownedList(req.user.id, id))) return res.status(404).json({ error: 'List not found.' });
    const { rows } = await pool.query(
      `INSERT INTO items (list_id, text, due_date, important, position)
       VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(position), 0) + 1 FROM items WHERE list_id = $1))
       RETURNING id, list_id, text, done, due_date, important, position`,
      [id, fields.text, fields.due_date ?? null, fields.important ?? false],
    );
    res.status(201).json({ item: rows[0] });
  }),
);

apiRouter.put(
  '/lists/:id/order',
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const ids = req.body?.ids;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > MAX_REORDER ||
      !ids.every((v) => Number.isInteger(v) && v > 0) ||
      new Set(ids).size !== ids.length
    ) {
      return bad(res, 'ids must be a list of distinct item ids.');
    }
    if (!(await ownedList(req.user.id, id))) return res.status(404).json({ error: 'List not found.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rowCount } = await client.query(
        `UPDATE items i SET position = o.ord
         FROM unnest($1::int[]) WITH ORDINALITY AS o(id, ord)
         WHERE i.id = o.id AND i.list_id = $2`,
        [ids, id],
      );
      if (rowCount !== ids.length) {
        await client.query('ROLLBACK');
        return bad(res, 'Some items do not belong to this list.');
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  }),
);

apiRouter.delete(
  '/lists/:id/items/completed',
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    if (!(await ownedList(req.user.id, id))) return res.status(404).json({ error: 'List not found.' });
    const { rowCount } = await pool.query('DELETE FROM items WHERE list_id = $1 AND done', [id]);
    res.json({ ok: true, deleted: rowCount });
  }),
);

/* Smart views across all of the user's lists */

const VIEWS = {
  today: 'NOT i.done AND i.due_date <= $2',
  scheduled: 'NOT i.done AND i.due_date IS NOT NULL',
  important: 'NOT i.done AND i.important',
};

apiRouter.get(
  '/views/:view',
  wrap(async (req, res) => {
    const where = VIEWS[req.params.view];
    if (!where) return res.status(404).json({ error: 'Not found.' });
    const today = parseDate(req.query.today);
    if (!today) return bad(res, 'today must be a date (YYYY-MM-DD).');
    const { rows } = await pool.query(
      `SELECT ${ITEM_COLS}, l.name AS list_name, l.color AS list_color
       FROM items i JOIN lists l ON l.id = i.list_id
       WHERE l.user_id = $1 AND ${where} AND $2::date IS NOT NULL
       ORDER BY i.due_date NULLS LAST, l.created_at, i.position, i.id`,
      [req.user.id, today],
    );
    res.json({ items: rows });
  }),
);

/* Single items */

apiRouter.patch(
  '/items/:id',
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const { fields, error } = readItemFields(req.body ?? {}, { requireText: false });
    if (error) return bad(res, error);
    const keys = Object.keys(fields);
    if (!keys.length) return bad(res, 'Nothing to update.');

    // Column names come from the fixed whitelist in readItemFields, values are parameters.
    const sets = keys.map((k, n) => `${k} = $${n + 3}`).join(', ');
    const { rows } = await pool.query(
      `UPDATE items i SET ${sets}
       FROM lists l
       WHERE i.id = $1 AND l.id = i.list_id AND l.user_id = $2
       RETURNING ${ITEM_COLS}`,
      [id, req.user.id, ...keys.map((k) => fields[k])],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Item not found.' });
    res.json({ item: rows[0] });
  }),
);

apiRouter.delete(
  '/items/:id',
  wrap(async (req, res) => {
    const { rowCount } = await pool.query(
      `DELETE FROM items i USING lists l
       WHERE i.id = $1 AND l.id = i.list_id AND l.user_id = $2`,
      [parseId(req.params.id), req.user.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'Item not found.' });
    res.json({ ok: true });
  }),
);
