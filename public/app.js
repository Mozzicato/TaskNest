const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const COLORS = [
  ['moss', 'Moss'],
  ['robin', 'Robin egg'],
  ['twig', 'Twig'],
  ['berry', 'Berry'],
  ['plum', 'Plum'],
  ['slate', 'Slate'],
];
const VIEW_META = {
  today: { title: 'Today', empty: ['Nothing due today', 'Items with a due date of today or earlier appear here.'] },
  scheduled: { title: 'Scheduled', empty: ['Nothing scheduled', 'Give an item a due date and it will show up here.'] },
  important: { title: 'Important', empty: ['No important items', 'Tap the star on an item to mark it as important.'] },
};
const ICON = {
  grip: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
  cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
};

const state = {
  lists: [],
  views: { today: 0, scheduled: 0, important: 0 },
  current: null, // { type: 'list', id } or { type: 'view', view }
  items: [],
  filter: 'all',
  doneOpen: localStorage.getItem('doneOpen') !== 'false',
  newImportant: false,
};

/* Dates (always the user's local calendar day) */
const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const parseLocal = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const dayDiff = (s) => Math.round((parseLocal(s) - parseLocal(today())) / 864e5);

function dueInfo(due) {
  const diff = dayDiff(due);
  const date = parseLocal(due);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const long = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  if (diff < 0) return { label: long, cls: 'overdue', spoken: `Overdue, was due ${long}` };
  if (diff === 0) return { label: 'Today', cls: 'today', spoken: 'Due today' };
  if (diff === 1) return { label: 'Tomorrow', cls: '', spoken: 'Due tomorrow' };
  if (diff < 7) {
    const wd = date.toLocaleDateString(undefined, { weekday: 'long' });
    return { label: wd, cls: '', spoken: `Due ${wd}` };
  }
  return { label: long, cls: '', spoken: `Due ${long}` };
}

/* Feedback */
let toastTimer;
function toast(message, { error = false, action, onAction } = {}) {
  const box = $('toast');
  $('toast-text').textContent = message;
  box.classList.toggle('error', error);
  const btn = $('toast-action');
  btn.hidden = !action;
  btn.textContent = action || '';
  btn.onclick = () => {
    box.hidden = true;
    onAction?.();
  };
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), action ? 6000 : 4000);
}

async function api(method, url, body, opts = {}) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    ...opts,
  });
  if (res.status === 401) {
    location.href = '/login';
    throw new Error('Your session has ended. Log in again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That did not work. Check your connection and try again.');
  return data;
}

async function run(fn) {
  try {
    await fn();
  } catch (err) {
    toast(err.message, { error: true });
  }
}

/* Dialogs */
function openDialog(dialog, { onSubmit, focus }) {
  const form = dialog.querySelector('form');
  return new Promise((resolve) => {
    let result = null;
    const submit = async (e) => {
      e.preventDefault();
      const value = await onSubmit();
      if (value === undefined) return; // validation failed; keep the dialog open
      result = value;
      dialog.close();
    };
    const close = () => dialog.close();
    const closers = dialog.querySelectorAll('[data-close]');
    const done = () => {
      form.removeEventListener('submit', submit);
      closers.forEach((b) => b.removeEventListener('click', close));
      dialog.removeEventListener('close', done);
      resolve(result);
    };
    form.addEventListener('submit', submit);
    closers.forEach((b) => b.addEventListener('click', close));
    dialog.addEventListener('close', done);
    dialog.showModal();
    focus?.focus();
  });
}

function confirmDelete(title, message, label) {
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  $('confirm-ok').textContent = label;
  return openDialog($('confirm-dialog'), { onSubmit: () => true, focus: $('confirm-dialog').querySelector('[data-close]') });
}

function listDialog(list) {
  $('list-dialog-title').textContent = list ? 'Edit list' : 'New list';
  $('list-submit').textContent = list ? 'Save' : 'Create list';
  $('list-name').value = list?.name ?? '';
  $('list-error').hidden = true;
  const chosen = list?.color ?? COLORS[state.lists.length % COLORS.length][0];
  const row = $('swatches');
  row.replaceChildren(
    ...COLORS.map(([key, label]) => {
      const wrap = el('label', `swatch c-${key}`);
      wrap.title = label;
      const input = el('input');
      input.type = 'radio';
      input.name = 'color';
      input.value = key;
      input.checked = key === chosen;
      input.setAttribute('aria-label', label);
      wrap.append(input);
      return wrap;
    }),
  );
  return openDialog($('list-dialog'), {
    focus: $('list-name'),
    onSubmit: () => {
      const name = $('list-name').value.trim();
      if (!name) {
        $('list-error').textContent = 'Give the list a name.';
        $('list-error').hidden = false;
        $('list-name').focus();
        return undefined;
      }
      return { name, color: row.querySelector('input:checked')?.value };
    },
  });
}

/* Rendering: sidebar */
const currentList = () =>
  state.current?.type === 'list' ? state.lists.find((l) => l.id === state.current.id) : undefined;

function renderSidebar() {
  document.querySelectorAll('.nav-btn[data-view]').forEach((b) => {
    const active = state.current?.type === 'view' && state.current.view === b.dataset.view;
    b.setAttribute('aria-current', active ? 'page' : 'false');
    const n = state.views[b.dataset.view] || 0;
    const count = b.querySelector('.count');
    count.textContent = n || '';
    count.classList.toggle('alert', b.dataset.view === 'today' && n > 0);
  });

  const ul = $('lists');
  ul.replaceChildren(
    ...state.lists.map((list) => {
      const li = el('li');
      const btn = el('button', `nav-btn list-btn c-${list.color}`);
      btn.type = 'button';
      btn.setAttribute('aria-current', currentList()?.id === list.id ? 'page' : 'false');
      const dot = el('span', 'dot');
      dot.setAttribute('aria-hidden', 'true');
      const name = el('span', 'nav-label', list.name);
      const count = el('span', 'count', list.open_count || '');
      count.setAttribute('aria-label', `${list.open_count} open`);
      btn.append(dot, name, count);
      btn.addEventListener('click', () => openList(list.id));
      li.append(btn);
      return li;
    }),
  );
  $('no-lists').hidden = state.lists.length > 0;
}

/* Rendering: main pane */
function renderMain() {
  const cur = state.current;
  document.body.classList.toggle('show-pane', !!cur);
  $('pane').hidden = !cur;
  $('welcome').hidden = !!cur;
  if (!cur) {
    const none = state.lists.length === 0;
    $('welcome-title').textContent = none ? 'Welcome to Task Nest' : 'Pick a list';
    $('welcome-text').textContent = none
      ? 'Create a list, add a few items, and tick them off as you go.'
      : 'Choose a list on the left, or open Today to see what is due.';
    $('welcome-action').hidden = !none;
    return;
  }

  const list = currentList();
  const isList = cur.type === 'list';
  $('list-actions').hidden = !isList;
  $('new-item-form').hidden = !isList;
  $('toolbar').hidden = !isList;
  $('progress').hidden = !isList;
  $('pane').className = `pane ${isList ? `c-${list.color}` : `view-${cur.view}`}`;

  if (isList) {
    $('pane-title').textContent = list.name;
    const total = state.items.length;
    const done = state.items.filter((i) => i.done).length;
    const open = total - done;
    $('pane-sub').textContent = total
      ? `${open} open, ${done} of ${total} done`
      : 'No items yet';
    const pct = total ? Math.round((done / total) * 100) : 0;
    $('progress-bar').style.width = `${pct}%`;
    $('progress').setAttribute('aria-valuenow', String(pct));
    document.querySelectorAll('[data-filter]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter)),
    );
  } else {
    $('pane-title').textContent = VIEW_META[cur.view].title;
    const open = state.items.filter((i) => !i.done).length;
    $('pane-sub').textContent =
      cur.view === 'today'
        ? new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
        : `${open} open ${open === 1 ? 'item' : 'items'} across your lists`;
  }
  renderItems();
}

function renderItems() {
  const cur = state.current;
  const isList = cur.type === 'list';
  const open = state.items.filter((i) => !i.done);
  const done = state.items.filter((i) => i.done);
  const canReorder = isList && state.filter !== 'done' && open.length > 1;
  $('reorder-hint').hidden = !canReorder;

  const main = $('items');
  const doneList = $('done-items');
  const section = $('done-section');

  if (!isList) {
    main.replaceChildren(...groupForView(cur.view, state.items));
    section.hidden = true;
  } else if (state.filter === 'done') {
    main.replaceChildren(...done.map((i) => itemRow(i, { draggable: false })));
    section.hidden = true;
  } else {
    main.replaceChildren(...open.map((i) => itemRow(i, { draggable: canReorder })));
    section.hidden = state.filter === 'open' || done.length === 0;
    $('done-label').textContent = `Completed (${done.length})`;
    $('done-toggle').setAttribute('aria-expanded', String(state.doneOpen));
    doneList.hidden = !state.doneOpen;
    doneList.replaceChildren(...done.map((i) => itemRow(i, { draggable: false })));
  }

  const shown = main.children.length + (section.hidden ? 0 : done.length);
  const empty = $('empty');
  empty.hidden = shown > 0;
  if (!shown) {
    let title;
    let text;
    if (!isList) [title, text] = VIEW_META[cur.view].empty;
    else if (!state.items.length) [title, text] = ['This list is empty', 'Type in the box above and press Enter to add your first item.'];
    else if (state.filter === 'open') [title, text] = ['All done', 'Every item in this list is ticked off.'];
    else [title, text] = ['Nothing done yet', 'Tick an item and it will move here.'];
    empty.replaceChildren(el('strong', '', title), el('span', '', text));
  }
}

function groupForView(view, items) {
  if (view === 'important') return items.map((i) => itemRow(i, { showList: true }));
  const groups = new Map();
  for (const item of items) {
    const diff = item.due_date ? dayDiff(item.due_date) : null;
    const key =
      diff === null ? 'No date' : diff < 0 ? 'Overdue' : diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff < 7 ? 'This week' : 'Later';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const out = [];
  for (const [key, group] of groups) {
    const head = el('li', `group-head${key === 'Overdue' ? ' overdue' : ''}`, key);
    head.setAttribute('role', 'presentation');
    out.push(head, ...group.map((i) => itemRow(i, { showList: true, hideDue: key === 'Today' })));
  }
  return out;
}

function itemRow(item, { draggable = false, showList = false, hideDue = false } = {}) {
  const li = el('li', `item${item.done ? ' done' : ''}${item.important ? ' important' : ''}`);
  li.dataset.id = item.id;

  if (draggable) {
    const grip = el('button', 'grip');
    grip.type = 'button';
    grip.innerHTML = ICON.grip;
    grip.setAttribute('aria-label', `Reorder "${item.text}". Use Alt and the arrow keys to move it.`);
    grip.addEventListener('pointerdown', (e) => startDrag(e, li));
    grip.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        moveItem(item.id, e.key === 'ArrowUp' ? -1 : 1);
      }
    });
    li.append(grip);
  } else {
    li.append(el('span', 'grip-space'));
  }

  const egg = el('input', 'egg');
  egg.type = 'checkbox';
  egg.checked = item.done;
  egg.setAttribute('aria-label', `Done: ${item.text}`);
  egg.addEventListener('change', () => toggleDone(item, egg.checked, li));

  const body = el('div', 'item-body');
  const text = el('button', 'item-text', item.text);
  text.type = 'button';
  text.title = 'Edit';
  text.addEventListener('click', () => editItem(item));
  body.append(text);

  const meta = el('div', 'item-meta');
  if (item.due_date && !hideDue) {
    const info = dueInfo(item.due_date);
    const chip = el('span', `chip due ${item.done ? '' : info.cls}`);
    chip.innerHTML = ICON.cal;
    chip.append(el('span', '', info.label));
    chip.setAttribute('aria-label', info.spoken);
    chip.setAttribute('role', 'img');
    meta.append(chip);
  }
  if (showList && item.list_name) {
    const chip = el('button', `chip list-chip c-${item.list_color}`);
    chip.type = 'button';
    chip.append(el('span', 'dot'), el('span', '', item.list_name));
    chip.setAttribute('aria-label', `Open list ${item.list_name}`);
    chip.addEventListener('click', () => openList(item.list_id));
    meta.append(chip);
  }
  if (meta.children.length) body.append(meta);

  const star = el('button', 'star-btn');
  star.type = 'button';
  star.innerHTML = ICON.star;
  star.setAttribute('aria-pressed', String(item.important));
  star.setAttribute('aria-label', `Important: ${item.text}`);
  star.addEventListener('click', () => toggleImportant(item));

  const del = el('button', 'icon-btn danger del-btn');
  del.type = 'button';
  del.innerHTML = ICON.trash;
  del.setAttribute('aria-label', `Delete "${item.text}"`);
  del.title = 'Delete';
  del.addEventListener('click', () => deleteItem(item));

  li.append(egg, body, star, del);
  return li;
}

/* Loading */
async function refreshSidebar() {
  const { lists, views } = await api('GET', `/api/lists?today=${today()}`);
  state.lists = lists;
  state.views = views;
  if (state.current?.type === 'list' && !currentList()) state.current = null;
  renderSidebar();
}

let loadToken = 0;
async function loadItems() {
  const token = ++loadToken;
  const cur = state.current;
  const url = cur.type === 'list' ? `/api/lists/${cur.id}/items` : `/api/views/${cur.view}?today=${today()}`;
  const { items } = await api('GET', url);
  if (token !== loadToken) return;
  state.items = items;
  renderMain();
}

function setCurrent(cur) {
  state.current = cur;
  state.items = [];
  state.filter = 'all';
  const hash = cur ? (cur.type === 'list' ? `#list/${cur.id}` : `#${cur.view}`) : '';
  if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname);
  renderSidebar();
  renderMain();
  $('items').replaceChildren();
  $('empty').hidden = true;
  if (cur) {
    run(loadItems);
    if (matchMedia('(max-width: 760px)').matches) window.scrollTo(0, 0);
  }
}
const openList = (id) => setCurrent({ type: 'list', id });
const openView = (view) => setCurrent({ type: 'view', view });

// Keeps the sidebar counts in step after a change, without blocking the UI.
let refreshTimer;
function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => run(refreshSidebar), 250);
}
function syncLocalCounts() {
  const list = currentList();
  if (list) {
    list.open_count = state.items.filter((i) => !i.done).length;
    list.total_count = state.items.length;
  }
  renderSidebar();
}

/* Item actions */
async function toggleDone(item, done, li) {
  if (done) li.classList.add('hatching');
  await run(async () => {
    const { item: saved } = await api('PATCH', `/api/items/${item.id}`, { done });
    Object.assign(item, saved);
  });
  // Let the hatch animation play before the item moves to the completed section.
  setTimeout(() => {
    syncLocalCounts();
    renderMain();
    refreshSoon();
  }, done ? 380 : 0);
}

async function toggleImportant(item) {
  await run(async () => {
    const { item: saved } = await api('PATCH', `/api/items/${item.id}`, { important: !item.important });
    Object.assign(item, saved);
    renderItems();
    refreshSoon();
  });
}

async function editItem(item) {
  $('item-text').value = item.text;
  $('item-due').value = item.due_date ?? '';
  $('item-important').checked = item.important;
  const dialog = $('item-dialog');
  let deleting = false;
  $('item-delete').onclick = () => {
    deleting = true;
    dialog.close();
  };
  const changes = await openDialog(dialog, {
    focus: $('item-text'),
    onSubmit: () => {
      const text = $('item-text').value.trim();
      if (!text) {
        $('item-text').focus();
        return undefined;
      }
      const due = $('item-due').value || null;
      const important = $('item-important').checked;
      const patch = {};
      if (text !== item.text) patch.text = text;
      if (due !== (item.due_date ?? null)) patch.due_date = due;
      if (important !== item.important) patch.important = important;
      return patch;
    },
  });
  if (deleting) return deleteItem(item);
  if (!changes || !Object.keys(changes).length) return;
  await run(async () => {
    const { item: saved } = await api('PATCH', `/api/items/${item.id}`, changes);
    Object.assign(item, saved);
    renderItems();
    refreshSoon();
  });
}

// Deletes are delayed a few seconds so they can be undone; leaving the page sends them at once.
const pendingDeletes = new Map();
function deleteItem(item) {
  const index = state.items.indexOf(item);
  if (index === -1) return;
  state.items.splice(index, 1);
  syncLocalCounts();
  renderMain();
  const timer = setTimeout(() => commitDelete(item.id), 6000);
  pendingDeletes.set(item.id, { timer, item });
  toast(`Deleted "${item.text.length > 40 ? `${item.text.slice(0, 40)}…` : item.text}"`, {
    action: 'Undo',
    onAction: () => {
      const pending = pendingDeletes.get(item.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingDeletes.delete(item.id);
      const stillHere =
        (state.current?.type === 'list' && state.current.id === item.list_id) || state.current?.type === 'view';
      if (stillHere) {
        state.items.splice(Math.min(index, state.items.length), 0, item);
        syncLocalCounts();
        renderMain();
      }
    },
  });
}
function commitDelete(id, keepalive = false) {
  if (!pendingDeletes.has(id)) return;
  pendingDeletes.delete(id);
  run(async () => {
    await api('DELETE', `/api/items/${id}`, undefined, { keepalive });
    refreshSoon();
  });
}
window.addEventListener('pagehide', () => {
  for (const [id, { timer }] of pendingDeletes) {
    clearTimeout(timer);
    commitDelete(id, true);
  }
});

/* Reordering */
function saveOrder() {
  const listId = state.current.id;
  const ids = [...state.items.filter((i) => !i.done), ...state.items.filter((i) => i.done)].map((i) => i.id);
  state.items = ids.map((id) => state.items.find((i) => i.id === id));
  run(() => api('PUT', `/api/lists/${listId}/order`, { ids }));
}

function moveItem(id, delta) {
  const open = state.items.filter((i) => !i.done);
  const from = open.findIndex((i) => i.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= open.length) return;
  [open[from], open[to]] = [open[to], open[from]];
  state.items = [...open, ...state.items.filter((i) => i.done)];
  renderItems();
  saveOrder();
  $('items').querySelector(`[data-id="${id}"] .grip`)?.focus();
}

function startDrag(e, li) {
  if (e.button !== 0) return;
  e.preventDefault();
  const ul = $('items');
  const grip = e.currentTarget;
  grip.setPointerCapture(e.pointerId);
  const grabOffset = e.clientY - li.getBoundingClientRect().top;
  const before = [...ul.children].map((n) => n.dataset.id).join();
  li.classList.add('dragging');
  ul.classList.add('sorting');

  const onMove = (ev) => {
    li.style.transform = '';
    const y = ev.clientY;
    const siblings = [...ul.children].filter((n) => n !== li);
    const next = siblings.find((n) => {
      const r = n.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    if (next) {
      if (li.nextElementSibling !== next) ul.insertBefore(li, next);
    } else if (ul.lastElementChild !== li) {
      ul.append(li);
    }
    const naturalTop = li.getBoundingClientRect().top;
    li.style.transform = `translateY(${y - grabOffset - naturalTop}px)`;
  };
  const onUp = () => {
    grip.removeEventListener('pointermove', onMove);
    grip.removeEventListener('pointerup', onUp);
    grip.removeEventListener('pointercancel', onUp);
    li.style.transform = '';
    li.classList.remove('dragging');
    ul.classList.remove('sorting');
    const order = [...ul.children].map((n) => Number(n.dataset.id));
    if (order.join() === before) return;
    const done = state.items.filter((i) => i.done);
    state.items = [...order.map((id) => state.items.find((i) => i.id === id)), ...done];
    saveOrder();
  };
  grip.addEventListener('pointermove', onMove);
  grip.addEventListener('pointerup', onUp);
  grip.addEventListener('pointercancel', onUp);
}

/* List actions */
async function createList() {
  const values = await listDialog();
  if (!values) return;
  await run(async () => {
    const { list } = await api('POST', '/api/lists', values);
    state.lists.push(list);
    openList(list.id);
    $('new-item-text').focus();
  });
}

/* Wiring */
$('new-list').addEventListener('click', createList);
$('no-lists').addEventListener('click', createList);
$('welcome-action').addEventListener('click', createList);
document.querySelectorAll('.nav-btn[data-view]').forEach((b) => b.addEventListener('click', () => openView(b.dataset.view)));

// The add bar's date field stays collapsed to an icon until a date is chosen.
const dueInput = $('new-item-due');
const syncDuePill = () => dueInput.closest('.date-pill').classList.toggle('has-date', !!dueInput.value);
dueInput.addEventListener('change', () => {
  syncDuePill();
  // Return to the text box so Enter adds the item straight after picking a date.
  if (dueInput.value) $('new-item-text').focus();
});
dueInput.closest('.date-pill').addEventListener('click', (e) => {
  if (e.target === dueInput && dueInput.value) return;
  e.preventDefault();
  try {
    dueInput.showPicker();
  } catch {
    dueInput.focus();
  }
});

$('new-item-important').addEventListener('click', () => {
  state.newImportant = !state.newImportant;
  $('new-item-important').setAttribute('aria-pressed', String(state.newImportant));
});

$('new-item-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('new-item-text');
  const text = input.value.trim();
  if (!text) {
    toast('Type what you need to do, then press Add.', { error: true });
    return input.focus();
  }
  const listId = state.current.id;
  run(async () => {
    const { item } = await api('POST', `/api/lists/${listId}/items`, {
      text,
      due_date: $('new-item-due').value || null,
      important: state.newImportant,
    });
    if (state.current?.id !== listId) return;
    state.items.push(item);
    input.value = '';
    $('new-item-due').value = '';
    syncDuePill();
    state.newImportant = false;
    $('new-item-important').setAttribute('aria-pressed', 'false');
    if (state.filter === 'done') state.filter = 'all';
    syncLocalCounts();
    renderMain();
    refreshSoon();
    input.focus();
  });
});

$('edit-list').addEventListener('click', async () => {
  const list = currentList();
  const values = await listDialog(list);
  if (!values || (values.name === list.name && values.color === list.color)) return;
  run(async () => {
    const { list: saved } = await api('PATCH', `/api/lists/${list.id}`, values);
    Object.assign(list, saved);
    renderSidebar();
    renderMain();
  });
});

$('delete-list').addEventListener('click', async () => {
  const list = currentList();
  const n = state.items.length;
  const ok = await confirmDelete(
    'Delete this list?',
    `"${list.name}" and its ${n} ${n === 1 ? 'item' : 'items'} will be deleted. This cannot be undone.`,
    'Delete list',
  );
  if (!ok) return;
  run(async () => {
    await api('DELETE', `/api/lists/${list.id}`);
    state.lists = state.lists.filter((l) => l.id !== list.id);
    setCurrent(null);
    toast(`Deleted "${list.name}"`);
    refreshSoon();
  });
});

$('clear-done').addEventListener('click', async () => {
  const done = state.items.filter((i) => i.done).length;
  const ok = await confirmDelete(
    'Clear completed items?',
    `${done} completed ${done === 1 ? 'item' : 'items'} will be deleted from this list.`,
    'Clear completed',
  );
  if (!ok) return;
  const listId = state.current.id;
  run(async () => {
    await api('DELETE', `/api/lists/${listId}/items/completed`);
    state.items = state.items.filter((i) => !i.done);
    syncLocalCounts();
    renderMain();
    refreshSoon();
  });
});

$('done-toggle').addEventListener('click', () => {
  state.doneOpen = !state.doneOpen;
  localStorage.setItem('doneOpen', String(state.doneOpen));
  renderItems();
});

document.querySelectorAll('[data-filter]').forEach((b) =>
  b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    renderMain();
  }),
);

$('item-due-clear').addEventListener('click', () => ($('item-due').value = ''));
$('back').addEventListener('click', () => setCurrent(null));

$('logout').addEventListener('click', () =>
  run(async () => {
    for (const [id, { timer }] of pendingDeletes) {
      clearTimeout(timer);
      pendingDeletes.delete(id);
      await api('DELETE', `/api/items/${id}`).catch(() => {});
    }
    await api('POST', '/api/auth/logout');
    location.href = '/login';
  }),
);

function syncThemeButton() {
  const dark = document.documentElement.dataset.theme === 'dark';
  $('theme-toggle').setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
}
$('theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('theme', next);
  syncThemeButton();
});
syncThemeButton();

// "N" starts a new item (or a new list when no list is open), unless the user is typing.
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'n' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  if (state.current?.type === 'list') $('new-item-text').focus();
  else createList();
});

function routeFromHash() {
  const m = location.hash.match(/^#list\/(\d+)$/);
  if (m && state.lists.some((l) => l.id === Number(m[1]))) return { type: 'list', id: Number(m[1]) };
  const view = location.hash.slice(1);
  if (VIEW_META[view]) return { type: 'view', view };
  return null;
}

run(async () => {
  const { user } = await api('GET', '/api/auth/me');
  $('user-email').textContent = user.email;
  await refreshSidebar();
  let start = routeFromHash();
  // On wider screens, open something useful straight away.
  if (!start && matchMedia('(min-width: 761px)').matches) {
    if (state.views.today) start = { type: 'view', view: 'today' };
    else if (state.lists.length) start = { type: 'list', id: state.lists[0].id };
  }
  setCurrent(start);
});
