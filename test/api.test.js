import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { app } from '../server/app.js';
import { initDb, pool } from '../server/db.js';

process.env.NODE_ENV = 'test';

let server;
let base;

before(async () => {
  await initDb();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await pool.end();
});

class Client {
  cookie = '';
  async req(method, path, body) {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: this.cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data, res };
  }
}

const unique = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`;

describe('auth', () => {
  test('rejects empty, short and duplicate sign-ups', async () => {
    const c = new Client();
    assert.equal((await c.req('POST', '/api/auth/signup', {})).status, 400);
    assert.equal((await c.req('POST', '/api/auth/signup', { email: unique(), password: 'short' })).status, 400);
    const email = unique();
    assert.equal((await c.req('POST', '/api/auth/signup', { email, password: 'longenough1' })).status, 201);
    assert.equal((await new Client().req('POST', '/api/auth/signup', { email, password: 'longenough1' })).status, 409);
  });

  test('login, session persistence, logout and wrong credentials', async () => {
    const email = unique();
    await new Client().req('POST', '/api/auth/signup', { email, password: 'longenough1' });
    const c = new Client();
    assert.equal((await c.req('POST', '/api/auth/login', { email, password: 'wrongpass1' })).status, 401);
    assert.equal((await c.req('POST', '/api/auth/login', { email, password: 'longenough1' })).status, 200);
    assert.equal((await c.req('GET', '/api/auth/me')).data.user.email, email);
    const cookieBeforeLogout = c.cookie;
    assert.equal((await c.req('POST', '/api/auth/logout')).status, 200);
    assert.equal((await c.req('GET', '/api/auth/me')).status, 401);
    // The old token is revoked server-side, not just cleared from the browser.
    c.cookie = cookieBeforeLogout;
    assert.equal((await c.req('GET', '/api/auth/me')).status, 401);
  });

  test('rejects non-JSON request bodies', async () => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'email=a%40b.co&password=x',
    });
    assert.equal(res.status, 415);
  });

  test('signed-out visitors cannot reach data and are redirected', async () => {
    const c = new Client();
    assert.equal((await c.req('GET', '/api/lists')).status, 401);
    const { res } = await c.req('GET', '/');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login');
    assert.equal((await c.req('GET', '/app.html')).status, 302);
  });
});

describe('lists and items', () => {
  test('full lifecycle with open counts', async () => {
    const c = new Client();
    await c.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });
    const { data: l } = await c.req('POST', '/api/lists', { name: 'Chores' });
    const id = l.list.id;
    assert.equal((await c.req('POST', '/api/lists', { name: '  ' })).status, 400);

    const a = (await c.req('POST', `/api/lists/${id}/items`, { text: 'Dishes' })).data.item;
    await c.req('POST', `/api/lists/${id}/items`, { text: 'Laundry' });
    assert.equal((await c.req('GET', '/api/lists')).data.lists[0].open_count, 2);

    assert.equal((await c.req('PATCH', `/api/items/${a.id}`, { done: true })).data.item.done, true);
    assert.equal((await c.req('GET', '/api/lists')).data.lists[0].open_count, 1);
    assert.equal((await c.req('PATCH', `/api/items/${a.id}`, { done: false })).data.item.done, false);
    assert.equal((await c.req('PATCH', `/api/items/${a.id}`, { text: 'Wash dishes' })).data.item.text, 'Wash dishes');

    assert.equal((await c.req('PATCH', `/api/lists/${id}`, { name: 'House' })).data.list.name, 'House');
    await c.req('PATCH', `/api/items/${a.id}`, { done: true });
    assert.equal((await c.req('DELETE', `/api/lists/${id}/items/completed`)).status, 200);
    assert.equal((await c.req('GET', `/api/lists/${id}/items`)).data.items.length, 1);
    await c.req('POST', `/api/lists/${id}/items`, { text: 'Dishes again' });
    const again = (await c.req('GET', `/api/lists/${id}/items`)).data.items.find((i) => i.text === 'Dishes again');
    a.id = again.id;
    assert.equal((await c.req('DELETE', `/api/items/${a.id}`)).status, 200);
    assert.equal((await c.req('GET', `/api/lists/${id}/items`)).data.items.length, 1);
    assert.equal((await c.req('DELETE', `/api/lists/${id}`)).status, 200);
    assert.equal((await c.req('GET', '/api/lists')).data.lists.length, 0);
  });

  test('users cannot read or change each other\'s data', async () => {
    const alice = new Client();
    const bob = new Client();
    await alice.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });
    await bob.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });

    const listId = (await alice.req('POST', '/api/lists', { name: 'Private' })).data.list.id;
    const itemId = (await alice.req('POST', `/api/lists/${listId}/items`, { text: 'Secret' })).data.item.id;

    assert.equal((await bob.req('GET', '/api/lists')).data.lists.length, 0);
    assert.equal((await bob.req('GET', `/api/lists/${listId}/items`)).status, 404);
    assert.equal((await bob.req('POST', `/api/lists/${listId}/items`, { text: 'x' })).status, 404);
    assert.equal((await bob.req('PATCH', `/api/lists/${listId}`, { name: 'Hacked' })).status, 404);
    assert.equal((await bob.req('PATCH', `/api/items/${itemId}`, { done: true })).status, 404);
    assert.equal((await bob.req('DELETE', `/api/items/${itemId}`)).status, 404);
    assert.equal((await bob.req('DELETE', `/api/lists/${listId}`)).status, 404);

    const items = (await alice.req('GET', `/api/lists/${listId}/items`)).data.items;
    assert.deepEqual(items.map((i) => [i.text, i.done]), [['Secret', false]]);
  });
});

describe('due dates, importance, ordering and smart views', () => {
  test('items accept and validate due dates and importance', async () => {
    const c = new Client();
    await c.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });
    const listId = (await c.req('POST', '/api/lists', { name: 'Dated', color: 'berry' })).data.list.id;
    assert.equal((await c.req('POST', '/api/lists', { name: 'Bad', color: 'neon' })).status, 400);

    const { data } = await c.req('POST', `/api/lists/${listId}/items`, { text: 'Pay rent', due_date: '2026-03-01', important: true });
    assert.equal(data.item.due_date, '2026-03-01');
    assert.equal(data.item.important, true);
    assert.equal((await c.req('POST', `/api/lists/${listId}/items`, { text: 'x', due_date: '2026-02-30' })).status, 400);
    assert.equal((await c.req('POST', `/api/lists/${listId}/items`, { text: 'x', important: 'yes' })).status, 400);

    const cleared = await c.req('PATCH', `/api/items/${data.item.id}`, { due_date: null, important: false });
    assert.equal(cleared.data.item.due_date, null);
    assert.equal(cleared.data.item.important, false);
    assert.equal(cleared.data.item.text, 'Pay rent');
  });

  test('reorder saves positions and rejects foreign ids', async () => {
    const c = new Client();
    await c.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });
    const listId = (await c.req('POST', '/api/lists', { name: 'Order' })).data.list.id;
    const ids = [];
    for (const text of ['a', 'b', 'c']) ids.push((await c.req('POST', `/api/lists/${listId}/items`, { text })).data.item.id);

    assert.equal((await c.req('PUT', `/api/lists/${listId}/order`, { ids: [ids[2], ids[0], ids[1]] })).status, 200);
    const texts = (await c.req('GET', `/api/lists/${listId}/items`)).data.items.map((i) => i.text);
    assert.deepEqual(texts, ['c', 'a', 'b']);

    const other = new Client();
    await other.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });
    const otherList = (await other.req('POST', '/api/lists', { name: 'Mine' })).data.list.id;
    const otherItem = (await other.req('POST', `/api/lists/${otherList}/items`, { text: 'z' })).data.item.id;
    // Someone else's item cannot be pulled into my list's order, and my list cannot be reordered by them.
    assert.equal((await c.req('PUT', `/api/lists/${listId}/order`, { ids: [ids[0], otherItem] })).status, 400);
    assert.equal((await other.req('PUT', `/api/lists/${listId}/order`, { ids })).status, 404);
    assert.equal((await c.req('PUT', `/api/lists/${listId}/order`, { ids: [ids[0], ids[0]] })).status, 400);
  });

  test('smart views only show the user\'s own open items', async () => {
    const c = new Client();
    await c.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });
    const listId = (await c.req('POST', '/api/lists', { name: 'Views' })).data.list.id;
    const add = (body) => c.req('POST', `/api/lists/${listId}/items`, body);
    await add({ text: 'overdue', due_date: '2026-01-01' });
    await add({ text: 'today', due_date: '2026-01-10' });
    await add({ text: 'later', due_date: '2026-02-01', important: true });
    const doneItem = (await add({ text: 'done today', due_date: '2026-01-10' })).data.item;
    await c.req('PATCH', `/api/items/${doneItem.id}`, { done: true });

    const view = async (v) => (await c.req('GET', `/api/views/${v}?today=2026-01-10`)).data.items.map((i) => i.text);
    assert.deepEqual(await view('today'), ['overdue', 'today']);
    assert.deepEqual(await view('scheduled'), ['overdue', 'today', 'later']);
    assert.deepEqual(await view('important'), ['later']);
    assert.equal((await c.req('GET', '/api/views/today')).status, 400);
    assert.equal((await c.req('GET', '/api/views/nope?today=2026-01-10')).status, 404);

    const { data } = await c.req('GET', '/api/lists?today=2026-01-10');
    assert.deepEqual(data.views, { today: 2, scheduled: 3, important: 1 });

    const stranger = new Client();
    await stranger.req('POST', '/api/auth/signup', { email: unique(), password: 'longenough1' });
    assert.equal((await stranger.req('GET', '/api/views/scheduled?today=2026-01-10')).data.items.length, 0);
  });
});
