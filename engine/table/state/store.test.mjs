// The store runs here against a stand-in wire, clock and storage. Time moves only with `advance`; a request
// waits until the test answers it; the "server" pushes events with `send`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textTag } from '../../../shared/ids.ts';
import { PROTOCOL } from '../../../shared/protocol.ts';
import { FLUSH_MS, RETRY_MS } from './outbox.ts';
import { EDITS_FIRST_MS, MOVE_MS, createStore } from './store.ts';

const TOPICS = ['me', 'phase', 'settings', 'campaign', 'chars', 'tokens', 'moves', 'abilities', 'roster', 'selection', 'pending', 'problems'];
const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const SWITCHES = { camLock: false, marks: false, lockSheets: false };
const CAMPAIGN = {
  title: 'Кампания',
  statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
  policy: { claims: true, playerCreate: true, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4 },
};
const COUNTERS = [{ id: 'ce', name: 'Проклятая энергия', cur: 6, max: 10 }];
const VITALS = { hp: 31, hpMax: 31, hpTemp: 0, counters: COUNTERS };
const GOBLIN_VITALS = { hp: 7, hpMax: 7, hpTemp: 0, counters: [{ id: 'rage', name: 'Ярость', cur: 1, max: 3 }] };

const SHEET = {
  rev: 1, id: 'yuli', kind: 'pc', unique: true, owner: 'Аня', name: 'Юлий', subtitle: 'Первый курс', portrait: null, look: LOOK,
  stats: [10, 11, 12, 13, 14, 15], defense: 15, speed: 30, vitals: VITALS, notes: 'старые заметки', abilities: ['punch', 'ghost', 'kick'],
};
const yuliSheet = (over = {}) => ({ view: 'sheet', ...SHEET, ...over });
const yuliGm = (over = {}) => ({ view: 'gm', ...SHEET, gmNotes: 'тайна', ...over });
const card = (id, name, over = {}) => ({
  view: 'card', rev: 1, id, kind: 'pc', owner: null, name, subtitle: '', portrait: null, look: LOOK, hp: { hp: 20, hpMax: 28, hpTemp: 0 }, ...over,
});
const mirraCard = (over = {}) => card('mirra', 'Мирра', { owner: 'Боря', ...over });
const goblinGm = (over = {}) => ({
  view: 'gm', rev: 1, id: 'goblin', kind: 'npc', unique: false, owner: null, name: 'Гоблин', subtitle: '', portrait: null, look: LOOK,
  stats: [8, 14, 10, 10, 8, 8], defense: 13, speed: 30, vitals: GOBLIN_VITALS, notes: '', gmNotes: '', abilities: ['punch'], ...over,
});
const token = (id, char, over = {}) => ({ rev: 1, id, char, p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...over });
const ability = (id, name, over = {}) => ({
  view: 'public', rev: 1, id, name, icon: { glyph: '✊', color: '#e04040' }, description: '', cost: '', range: null, target: { kind: 'self' }, ...over,
});

function snapshot(table, over = {}) {
  return {
    protocol: PROTOCOL, now: 1_000_000, scene: 'example', you: { role: 'player', name: 'Аня' },
    reveals: [], props: [], settings: SWITCHES, roster: [], link: null,
    table: { campaign: CAMPAIGN, chars: [], tokens: [], abilities: [], ...table },
    casts: [], problems: [], fxCatalog: 0, ...over,
  };
}
/** What Аня receives: her Юлий as a sheet, Боря's Мирра and the free Надя as cards. */
const playerSnapshot = (over = {}, table = {}) =>
  snapshot({
    chars: [yuliSheet(), mirraCard(), card('nadya', 'Надя')],
    tokens: [token('t-yuli', 'yuli', { p: [1, 0, 1] }), token('t-mirra', 'mirra', { p: [3, 0, 3] })],
    abilities: [ability('punch', 'Расходящийся кулак'), ability('kick', 'Пинок')],
    ...table,
  }, over);
/** What the GM receives: everything, a template with two figurines of their own, one of them hidden. */
const gmSnapshot = (over = {}, table = {}) =>
  snapshot({
    chars: [yuliGm(), goblinGm(), { ...mirraCard(), view: 'gm', unique: true, stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30, vitals: { ...VITALS }, notes: '', gmNotes: '', abilities: [] }],
    tokens: [
      token('t-yuli', 'yuli', { p: [1, 0, 1] }),
      token('t-gob1', 'goblin', { p: [5, 0, 5], label: 'Гоблин 1', vitals: GOBLIN_VITALS }),
      token('t-gob2', 'goblin', { p: [6, 0, 6], label: 'Гоблин 2', hidden: true, vitals: GOBLIN_VITALS }),
      token('t-mirra', 'mirra', { p: [3, 0, 3] }),
    ],
    ...table,
  }, { you: { role: 'gm', name: '' }, ...over });

const figure = (id, p) => ({ token: id, p, ry: 0, h: 1.7, r: 0.3 });
function cast(over = {}) {
  return {
    id: 'c1', at: 1_000_300, dur: 1.2, seed: 7, by: 'Аня', name: 'Расходящийся кулак', icon: { glyph: '✊', color: '#e04040' },
    kind: 'point', area: null, caster: figure('t-yuli', [1, 0, 1]), targets: [], picked: false, point: [4, 0, 4],
    face: 1.5, move: null, committed: true, fx: { blocks: [] }, ...over,
  };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

function memory() {
  const map = new Map();
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => (v === null ? map.delete(k) : map.set(k, v)) };
}

function bench() {
  const begun = [];
  const clock = { now: 1_000_000 };
  /** How far the server clock the store reads is from the clock the timers run on: a first measurement moves it. */
  const skew = { ms: 0 };
  const timers = [];
  const calls = [];
  const handlers = new Map();
  const links = [];
  const link = { up: false };
  const wire = {
    connected: () => link.up,
    on: (event, fn) => {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    onLink: (fn) => links.push(fn),
    request: (event, raw, ms) => {
      // the request id of a sheet or figurine patch is kept apart, so a test reads the patch as the server reads it
      const plain = raw !== null && typeof raw === 'object';
      const { rid, ...rest } = plain ? raw : {};
      const call = { kind: 'request', event, req: plain ? rest : raw, rid, ms, online: link.up, at: clock.now };
      calls.push(call);
      if (!link.up) return Promise.resolve({ ok: false, code: 'offline' });
      return new Promise((resolve) => {
        call.answer = resolve;
      });
    },
    volatile: (event, req) => {
      calls.push({ kind: 'volatile', event, req, online: link.up, at: clock.now });
    },
  };
  const later = (fn, ms) => {
    const timer = { at: clock.now + ms, fn, live: true };
    timers.push(timer);
    return () => {
      timer.live = false;
    };
  };
  const advance = (ms) => {
    const end = clock.now + ms;
    for (;;) {
      const due = timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      clock.now = due.at;
      due.live = false;
      due.fn();
    }
    clock.now = end;
  };
  const prefs = memory();
  const tab = memory();
  const rejected = [];
  const lost = [];
  const left = [];
  const resent = [];
  const notices = [];
  const store = createStore({
    wire, later, now: () => clock.now + skew.ms, prefs, tab,
    onReject: (what, id, res) => rejected.push({ what, id, res }),
    onLost: (texts, res) => lost.push([texts, typeof res === 'string' ? res : res.code]),
    onOther: (texts, short) => left.push([texts, short]),
    onResent: (n) => resent.push(n),
    onBegun: () => begun.push(true),
    onNotice: (n) => notices.push(n),
  });
  const changes = [];
  store.on(TOPICS, (c) => changes.push(c));
  const server = {
    connect() {
      link.up = true;
      links.forEach((fn) => fn(true));
    },
    disconnect() {
      link.up = false;
      links.forEach((fn) => fn(false));
    },
    send(event, ...args) {
      (handlers.get(event) ?? []).forEach((fn) => fn(...args));
    },
  };
  const requests = (event) => calls.filter((c) => c.kind === 'request' && (event === undefined || c.event === event));
  const volatiles = () => calls.filter((c) => c.kind === 'volatile');
  const join = (snap) => {
    server.connect();
    server.send('snapshot', snap);
  };
  /** Changes reported from now on. */
  const mark = () => {
    const from = changes.length;
    return () => changes.slice(from);
  };
  const has = (list, topic, id) => list.some((c) => c.topic === topic && (id === undefined ? !c.ids : c.ids?.includes(id)));
  return { store, server, clock, skew, advance, calls, requests, volatiles, changes, rejected, lost, left, resent, begun, notices, prefs, tab, join, mark, has };
}

test('a button of the fight or of the objects goes after the edits made before it, also behind an unanswered one', async () => {
  const b = bench();
  b.join(gmSnapshot());
  const burns = (id) => b.store.patchToken('t-gob1', { conditions: [{ id, set: { rounds: 2 } }] });
  const events = () => b.requests().map((c) => c.event);
  burns('Горит');
  void b.store.turnSet({ kind: 'next', round: 1 });
  await settled();
  assert.deepEqual(events(), ['token:patch', 'turn:set'], 'the draft does not wait out its own time');
  burns('Мокрый');
  const turn = b.store.turnSet({ kind: 'next', round: 2 });
  void b.store.objectSet({ kind: 'undo' });
  b.advance(300);
  await settled();
  assert.equal(events().length, 2, 'the first edit has no answer yet, the second waits behind it');
  b.requests()[0].answer({ ok: true });
  await settled();
  b.advance(100);
  await settled();
  assert.deepEqual(events().slice(2), ['token:patch', 'turn:set', 'object:set']);
  b.requests('turn:set')[1].answer({ ok: true });
  assert.deepEqual(await turn, { ok: true });
  // an edit that gets no answer does not hold the fight for ever
  burns('Спит');
  burns('Горит');
  b.advance(200);
  burns('Мокрый');
  void b.store.turnSet({ kind: 'next', round: 3 });
  for (let ms = 0; ms <= EDITS_FIRST_MS; ms += 30) {
    b.advance(30);
    await settled();
  }
  assert.equal(events().at(-1), 'turn:set');
});

test('an edit the server has shown as made is not laid over what came of it since, its answer still on the way', async () => {
  const b = bench();
  b.join(gmSnapshot());
  const char = (rev, over) => b.server.send('delta', { chars: [yuliGm({ rev, ...over })] });
  const defense = () => b.store.char('yuli').defense;
  b.store.patchChar('yuli', { defense: 20 });
  b.advance(FLUSH_MS);
  assert.equal(defense(), 20);
  char(2, { subtitle: 'Второй курс' });
  assert.equal(defense(), 20, 'news of something else leave the edit where it is');
  char(3, { defense: 20 });
  char(4, { defense: 12 });
  assert.equal(defense(), 12, 'another hand changed it after that');
  b.server.disconnect();
  b.join(gmSnapshot());
  assert.equal(defense(), 20, 'a server started anew has lost it: the edit goes again');
  b.requests('char:patch').at(-1).answer({ ok: true });
  await settled();
  assert.deepEqual([b.requests('char:patch').length, b.rejected.length], [2, 0]);
});

// ── phase and identity ──────────────────────────────────────────────────────

test('the phase follows the link and the snapshot; another protocol stops everything', async () => {
  const b = bench();
  const phases = [];
  b.store.on('phase', () => phases.push(b.store.phase()));
  assert.equal(b.store.phase(), 'connecting');
  b.server.connect();
  b.server.send('snapshot', playerSnapshot());
  b.server.disconnect();
  b.server.connect();
  b.server.send('snapshot', playerSnapshot());
  assert.deepEqual(phases, ['syncing', 'ready', 'offline', 'syncing', 'ready']);

  b.server.send('snapshot', playerSnapshot({ protocol: PROTOCOL - 1 }));
  assert.equal(b.store.phase(), 'stale');
  const before = b.calls.length;
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [2, 0, 2], 0);
  b.store.drop('t-yuli', [2, 0, 2], 0);
  b.store.setSettings({ lockSheets: true });
  b.advance(FLUSH_MS * 10);
  assert.deepEqual(await b.store.claimChar('nadya'), { ok: false, code: 'offline' });
  assert.equal(b.calls.length, before, 'a stale page sends nothing');
  b.server.disconnect();
  b.server.connect();
  assert.equal(b.store.phase(), 'stale', 'only a snapshot of this protocol ends it');
  b.server.send('snapshot', playerSnapshot());
  assert.equal(b.store.phase(), 'ready');
});

test('a handshake refused for another protocol makes the page stale at once; other refusals do not', async () => {
  const b = bench();
  b.server.send('connect_error', new Error('websocket error'));
  assert.equal(b.store.phase(), 'connecting');
  b.server.send('connect_error', new Error('protocol'));
  assert.equal(b.store.phase(), 'stale');
  b.store.patchChar('yuli', { name: 'Игнатий' });
  assert.deepEqual(await b.store.claimChar('nadya'), { ok: false, code: 'offline' });
  b.server.connect();
  assert.equal(b.store.phase(), 'stale', 'a link alone does not end it');
  assert.deepEqual(b.calls, [], 'a stale page sends nothing');
});

test('the viewer is whoever the snapshot names; before it the screen is nobody', () => {
  const b = bench();
  assert.deepEqual(b.store.me(), { role: 'spectator', name: '' });
  b.join(playerSnapshot({ you: { role: 'player', name: 'Аня' } }));
  assert.deepEqual(b.store.me(), { role: 'player', name: 'Аня' });
});

test('a socket that is already connected when the store starts is syncing', () => {
  const b = bench();
  assert.equal(b.store.phase(), 'connecting');
  const handlers = [];
  const store = createStore({
    wire: { connected: () => true, on: (e, fn) => handlers.push([e, fn]), onLink: () => {}, request: async () => ({ ok: true }), volatile: () => {} },
    later: () => () => {}, now: () => 0, prefs: memory(), tab: memory(), onReject() {}, onResent() {}, onNotice() {},
  });
  assert.equal(store.phase(), 'syncing');
});

// ── views and edits ─────────────────────────────────────────────────────────

test('an element added without an id leaves the page with an id of its own, so the server never makes a second one', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { ops: [{ op: 'add', list: 'pages', item: { title: 'Новая страница', text: '' } }, { op: 'add', list: 'pages', item: { id: 'mine', title: 'Своя', text: '' } }] });
  b.advance(FLUSH_MS);
  const [sent] = b.requests('char:patch');
  const [first, second] = sent.req.set.ops;
  assert.match(first.item.id, /^[a-z0-9]{12}$/);
  assert.equal(second.item.id, 'mine');
});

test('views include unconfirmed edits; the answer keeps or drops them', async () => {
  const b = bench();
  b.join(playerSnapshot());
  const seen = b.mark();
  b.store.patchChar('yuli', { name: 'Игнатий', vitals: { hp: 24 } });
  assert.equal(b.store.char('yuli').name, 'Игнатий');
  assert.equal(b.store.char('yuli').vitals.hp, 24);
  assert.equal(b.store.chars().find((c) => c.id === 'yuli').name, 'Игнатий');
  assert.equal(b.store.pending('char', 'yuli'), true);
  assert.ok(b.has(seen(), 'chars', 'yuli') && b.has(seen(), 'pending', 'yuli'));

  b.advance(FLUSH_MS);
  const name = b.requests('char:patch').find((r) => r.req.set.name);
  const hp = b.requests('char:patch').find((r) => r.req.set.vitals);
  assert.deepEqual(name.req, { id: 'yuli', set: { name: 'Игнатий' } });
  assert.deepEqual(hp.req, { id: 'yuli', set: { vitals: { hp: 24 } } });
  assert.equal(b.requests().length, 2, 'two lanes, two patches');

  b.server.send('delta', { chars: [yuliSheet({ vitals: { ...VITALS, hp: 24 } })] });
  hp.answer({ ok: true, rev: 2 });
  name.answer({ ok: false, code: 'locked' });
  await settled();
  assert.equal(b.store.char('yuli').name, 'Юлий', 'the refused name falls back');
  assert.equal(b.store.char('yuli').vitals.hp, 24, 'the HP of the other lane is saved');
  assert.equal(b.store.pending('char', 'yuli'), false);
  assert.deepEqual(b.rejected, [{ what: 'char', id: 'yuli', res: { ok: false, code: 'locked' } }]);
});

const LONG = 'Выросла у переправы и знает все броды.';

test('words the server does not take are handed back, and the sheet knows that its last edit was refused', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.store.patchChar('yuli', { ops: [{ op: 'patch', list: 'features', id: 'f1', set: { text: LONG } }] });
  b.advance(FLUSH_MS);
  assert.equal(b.store.refused('yuli'), false);
  b.requests('char:patch')[0].answer({ ok: false, code: 'locked' });
  await settled();
  assert.deepEqual(b.lost, [[[LONG], 'locked']]);
  assert.equal(b.store.refused('yuli'), true);
  b.store.patchChar('yuli', { vitals: { hp: 24 } });
  assert.equal(b.store.refused('yuli'), false);
});

test('words typed for a character who is deleted meanwhile are handed back, with the link up and after it was down', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.server.send('delta', { gone: { chars: ['yuli'] } });
  b.store.patchChar('yuli', { subtitle: LONG });
  assert.deepEqual(b.lost.splice(0), [[[LONG], 'gone']]);

  const away = bench();
  away.join(playerSnapshot());
  away.server.disconnect();
  away.store.patchChar('yuli', { subtitle: LONG });
  away.join(playerSnapshot({}, { chars: [mirraCard()], tokens: [] }));
  assert.deepEqual(away.lost, [[[LONG], 'gone']]);
});

test('an entity without edits is handed out as the server sent it', () => {
  const b = bench();
  const snap = playerSnapshot();
  b.join(snap);
  assert.equal(b.store.char('mirra'), snap.table.chars[1]);
  assert.equal(b.store.token('t-mirra'), snap.table.tokens[1]);
  assert.equal(b.store.char('ghost'), undefined);
  assert.equal(b.store.token('ghost'), undefined);
});

test('edits of an entity the store does not know are not sent', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('ghost', { name: 'Никто' });
  b.store.patchToken('ghost', { label: 'Никто' });
  b.store.patchVitals({ char: 'ghost', token: null }, { vitals: { hp: 1 } });
  b.advance(FLUSH_MS * 2);
  assert.deepEqual(b.requests(), []);
});

test('patchVitals goes to a figurine with vitals of its own, else to the character', () => {
  const b = bench();
  b.join(gmSnapshot());
  b.store.patchVitals({ char: 'goblin', token: 't-gob1' }, { vitals: { hp: 3 } });
  b.store.patchVitals({ char: 'yuli', token: 't-yuli' }, { vitals: { hp: 20 } });
  b.store.patchVitals({ char: 'goblin', token: null }, { vitals: { hpMax: 9 } });
  assert.equal(b.store.token('t-gob1').vitals.hp, 3);
  assert.equal(b.store.char('goblin').vitals.hp, 7);
  assert.equal(b.store.hpOf({ char: 'goblin', token: 't-gob1' }).hp, 3);
  assert.equal(b.store.hpOf({ char: 'goblin', token: null }).hpMax, 9);
  assert.equal(b.store.pending('token', 't-gob1'), true);
  b.advance(FLUSH_MS);
  assert.deepEqual(b.requests().map((r) => [r.event, r.req]).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))), [
    ['char:patch', { id: 'goblin', set: { vitals: { hpMax: 9 } } }],
    ['char:patch', { id: 'yuli', set: { vitals: { hp: 20 } } }],
    ['token:patch', { id: 't-gob1', vitals: { hp: 3 } }],
  ]);
});

test('a token edit goes out as token:patch, lane by lane', () => {
  const b = bench();
  b.join(gmSnapshot());
  b.store.patchToken('t-gob1', { hidden: true, label: 'Вожак', vitals: { hp: 2 } });
  assert.equal(b.store.token('t-gob1').hidden, true);
  assert.equal(b.store.token('t-gob1').label, 'Вожак');
  b.advance(FLUSH_MS);
  const reqs = b.requests('token:patch').map((r) => r.req);
  assert.equal(reqs.length, 2);
  assert.ok(reqs.some((r) => r.hidden === true && r.label === 'Вожак' && r.id === 't-gob1'));
  assert.ok(reqs.some((r) => r.vitals?.hp === 2 && r.id === 't-gob1'));
});

test('a text edit carries the tag of the text it started from', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { notes: 'один' });
  b.store.patchChar('yuli', { notes: 'один два' });
  assert.equal(b.store.char('yuli').notes, 'один два');
  b.advance(FLUSH_MS);
  const [first] = b.requests('char:patch');
  assert.deepEqual(first.req, { id: 'yuli', set: { notes: { base: textTag('старые заметки'), text: 'один два' } } });

  b.store.patchChar('yuli', { notes: 'один два три' });
  b.server.send('delta', { chars: [yuliSheet({ notes: 'один два' })] });
  first.answer({ ok: true, rev: 2 });
  await settled();
  b.advance(FLUSH_MS);
  assert.deepEqual(b.requests('char:patch')[1].req.set, { notes: { base: textTag('один два'), text: 'один два три' } });
});

test('the GM notes are a text of their own', () => {
  const b = bench();
  b.join(gmSnapshot());
  b.store.patchChar('yuli', { gmNotes: 'новая тайна', notes: 'видно владельцу' });
  b.advance(FLUSH_MS);
  const sets = b.requests('char:patch').map((r) => r.req.set);
  assert.deepEqual(sets.find((s) => s.gmNotes), { gmNotes: { base: textTag('тайна'), text: 'новая тайна' } });
  assert.deepEqual(sets.find((s) => s.notes), { notes: { base: textTag('старые заметки'), text: 'видно владельцу' } });
});

// ── text conflicts ──────────────────────────────────────────────────────────

/** Аня's notes are refused because the GM wrote «текст ведущего» meanwhile. */
async function conflicted() {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { notes: 'мой текст' });
  b.advance(FLUSH_MS);
  b.server.send('delta', { chars: [yuliSheet({ notes: 'текст ведущего' })] });
  const seen = b.mark();
  b.requests('char:patch')[0].answer({ ok: false, code: 'conflict', current: 'текст ведущего' });
  await settled();
  return { b, seen };
}

test('a conflict keeps both texts and sends nothing until the choice; mine goes out on top of theirs', async () => {
  const { b, seen } = await conflicted();
  assert.deepEqual(b.store.conflict('yuli', 'notes'), { mine: 'мой текст', current: 'текст ведущего' });
  assert.equal(b.store.conflict('yuli', 'gmNotes'), null);
  assert.deepEqual(b.rejected, [], 'a conflict is shown in the sheet, not as a toast');
  assert.ok(b.has(seen(), 'chars', 'yuli'));
  assert.equal(b.store.char('yuli').notes, 'текст ведущего');

  b.store.patchChar('yuli', { notes: 'мой текст, дописанный' });
  b.advance(FLUSH_MS * 5);
  assert.equal(b.requests('char:patch').length, 1, 'typing during the conflict stays on this screen');
  assert.deepEqual(b.store.conflict('yuli', 'notes'), { mine: 'мой текст, дописанный', current: 'текст ведущего' });

  b.store.resolveConflict('yuli', 'notes', 'mine');
  assert.equal(b.store.conflict('yuli', 'notes'), null);
  assert.equal(b.store.char('yuli').notes, 'мой текст, дописанный');
  b.advance(FLUSH_MS);
  assert.deepEqual(b.requests('char:patch')[1].req, {
    id: 'yuli', set: { notes: { base: textTag('текст ведущего'), text: 'мой текст, дописанный' } },
  });
});

test('choosing theirs drops my text', async () => {
  const { b } = await conflicted();
  const seen = b.mark();
  b.store.resolveConflict('yuli', 'notes', 'theirs');
  assert.equal(b.store.conflict('yuli', 'notes'), null);
  assert.ok(b.has(seen(), 'chars', 'yuli'));
  b.advance(FLUSH_MS * 5);
  assert.equal(b.requests('char:patch').length, 1);
  assert.equal(b.store.char('yuli').notes, 'текст ведущего');
  assert.equal(b.store.pending('char', 'yuli'), false);
});

test('a conflict whose stored text is the text sent counts as success', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { notes: 'мой текст' });
  b.advance(FLUSH_MS);
  b.requests('char:patch')[0].answer({ ok: false, code: 'conflict', current: 'мой текст' });
  await settled();
  assert.equal(b.store.conflict('yuli', 'notes'), null);
  assert.deepEqual(b.rejected, []);
  assert.equal(b.store.pending('char', 'yuli'), false);
});

test('typing that waited behind a refused text becomes mine, and nothing outdated goes out', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { notes: 'A' });
  b.advance(FLUSH_MS);
  b.store.patchChar('yuli', { notes: 'AB' });
  b.requests('char:patch')[0].answer({ ok: false, code: 'conflict', current: 'X' });
  await settled();
  assert.deepEqual(b.store.conflict('yuli', 'notes'), { mine: 'AB', current: 'X' });
  b.advance(FLUSH_MS * 5);
  assert.equal(b.requests('char:patch').length, 1);
  assert.equal(b.store.pending('char', 'yuli'), false);
});

test('the conflict follows the server text, and ends when the two texts meet or the sheet goes', async () => {
  const { b } = await conflicted();
  b.server.send('delta', { chars: [yuliSheet({ notes: 'ещё новее' })] });
  assert.deepEqual(b.store.conflict('yuli', 'notes'), { mine: 'мой текст', current: 'ещё новее' });
  b.server.send('delta', { chars: [yuliSheet({ notes: 'мой текст' })] });
  assert.equal(b.store.conflict('yuli', 'notes'), null, 'the server already holds my text');

  const again = await conflicted();
  again.b.server.send('delta', { chars: [mirraCard(), { ...card('yuli', 'Юлий'), owner: 'Боря' }] });
  assert.equal(again.b.store.conflict('yuli', 'notes'), null, 'a card has no notes to argue about');
});

/** Every copy of the last patch goes without an answer, to the end of the tries. */
async function silence(b) {
  for (let i = 0; i <= RETRY_MS.length; i++) {
    b.requests('char:patch').at(-1).answer({ ok: false, code: 'timeout' });
    await settled();
    if (i < RETRY_MS.length) b.advance(RETRY_MS[i]);
  }
}

test('given up without an answer: an edit the server\'s news already hold is not called lost, any other is', async () => {
  const ops = (add) => ({ ops: [{ op: 'add', list: 'pages', item: { id: 'pg-1', title: 'Лес', text: '' } }, ...add] });
  const records = { people: [], diary: [], inventory: { items: [] }, pages: [{ id: 'pg-1', title: 'Лес', text: '', vis: 'me' }] };
  for (const [name, edit, news, told] of [
    ['a value', { subtitle: 'маг' }, { subtitle: 'маг' }, 0],
    ['a value that is not there', { subtitle: 'маг' }, {}, 1],
    ['a step', { vitals: { hp: 20, was: { hp: 31 } } }, { vitals: { ...yuliSheet().vitals, hp: 20 } }, 0],
    ['a step not seen made', { vitals: { hp: 20, was: { hp: 31 } } }, {}, 1],
    ['a note', { notes: 'мой текст' }, { notes: 'мой текст' }, 0],
    ['a page added', ops([]), { records }, 0],
    ['a line of the quick note, which tells nothing', ops([{ op: 'quick', id: 'd-1', text: 'раз' }]), { records }, 1],
  ]) {
    const b = bench();
    b.join(playerSnapshot());
    b.store.patchChar('yuli', edit);
    b.advance(FLUSH_MS);
    b.server.send('delta', { chars: [yuliSheet({ rev: 2, ...news })] });
    await silence(b);
    assert.equal(b.rejected.length, told, name);
    assert.equal(b.store.conflict('yuli', 'notes'), null, name);
    assert.equal(b.store.pending('char', 'yuli'), false, name);
  }
});

test('a typed text without an answer stays for a choice, with the word that the server was silent', async () => {
  const b = bench();
  b.join(playerSnapshot());
  const theirs = b.store.char('yuli').notes;
  b.store.patchChar('yuli', { notes: 'мой текст' });
  b.advance(FLUSH_MS);
  await silence(b);
  assert.equal(b.rejected[0].res.code, 'timeout');
  assert.deepEqual(b.store.conflict('yuli', 'notes'), { mine: 'мой текст', current: theirs, silent: true });
  b.store.resolveConflict('yuli', 'notes', 'mine');
  b.advance(FLUSH_MS);
  assert.deepEqual(b.requests('char:patch').at(-1).req.set, { notes: { base: textTag(theirs), text: 'мой текст' } });
});

test('a text refusal other than a conflict is reported like any refusal', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { notes: 'мой текст' });
  b.advance(FLUSH_MS);
  b.requests('char:patch')[0].answer({ ok: false, code: 'forbidden' });
  await settled();
  assert.deepEqual(b.rejected, [{ what: 'char', id: 'yuli', res: { ok: false, code: 'forbidden' } }]);
  assert.equal(b.store.conflict('yuli', 'notes'), null);
});

// ── the link ────────────────────────────────────────────────────────────────

test('nothing goes out while disconnected; requests answer offline at once', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.server.disconnect();
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [2, 0, 2], 0);
  b.advance(MOVE_MS * 3);
  b.store.moveToken('t-yuli', [3, 0, 3], 0);
  b.store.drop('t-yuli', [3, 0, 3], 0);
  b.advance(FLUSH_MS * 10);
  assert.deepEqual(await b.store.createChar({ kind: 'pc', name: 'Мара' }), { ok: false, code: 'offline' });
  assert.deepEqual(await b.store.addCounter({ char: 'yuli', token: null }, 'Удача'), { ok: false, code: 'offline' });
  assert.deepEqual(await b.store.rename('Анна', true), { ok: false, code: 'offline' });
  assert.deepEqual(b.calls, []);
  assert.equal(b.store.char('yuli').name, 'Игнатий', 'the edit waits in the view');
  assert.deepEqual(b.store.token('t-yuli').p, [3, 0, 3], 'the drop shows where it was made');
  assert.equal(b.store.pending('char', 'yuli'), true);
  assert.equal(b.store.pending('token', 't-yuli'), true);
});

test('a patch whose answer timed out goes again alone under its request id; the edit made meanwhile shows and follows', async () => {
  const b = bench();
  b.join(gmSnapshot());
  b.store.patchChar('yuli', { vitals: { hp: 24 } });
  b.store.patchToken('t-gob1', { vitals: { hp: 2 } });
  b.advance(FLUSH_MS);
  const [first, tok] = [b.requests('char:patch')[0], b.requests('token:patch')[0]];
  assert.ok(typeof first.rid === 'string' && first.rid.length > 0, 'a sheet patch carries a request id');
  assert.ok(typeof tok.rid === 'string' && tok.rid.length > 0 && tok.rid !== first.rid, 'a figurine patch one of its own');
  b.store.patchChar('yuli', { vitals: { hp: 20 } });
  first.answer({ ok: false, code: 'timeout' });
  await settled();
  assert.equal(b.store.char('yuli').vitals.hp, 20, 'the newer edit still shows');
  b.advance(FLUSH_MS);
  const again = b.requests('char:patch')[1];
  assert.deepEqual(again.req, { id: 'yuli', set: { vitals: { hp: 24 } } }, 'the same patch, not merged with the newer edit');
  assert.equal(again.rid, first.rid);
  assert.equal(b.requests('char:patch').length, 2, 'the newer edit waits for its answer');
  assert.equal(b.store.char('yuli').vitals.hp, 20);
  again.answer({ ok: true, rev: 2 });
  await settled();
  const next = b.requests('char:patch')[2];
  assert.deepEqual(next.req, { id: 'yuli', set: { vitals: { hp: 20 } } });
  assert.notEqual(next.rid, first.rid);
  next.answer({ ok: true, rev: 3 });
  tok.answer({ ok: true });
  b.server.send('delta', { chars: [yuliGm({ vitals: { ...VITALS, hp: 20 } })] });
  await settled();
  assert.equal(b.store.pending('char', 'yuli'), false);
  assert.equal(b.store.char('yuli').vitals.hp, 20);
  assert.deepEqual(b.rejected, []);
});

const minus = (hp) => ({ vitals: { hp: hp - 1, was: { hp } } });
const at = (hp, over = {}) => ({ chars: [yuliGm({ vitals: { ...VITALS, hp, ...over } })] });

test('a step shows once: its news come before the answer, and another hand on the same number counts too', async () => {
  const b = bench();
  b.join(gmSnapshot());
  const shown = [];
  b.store.on('chars', () => shown.push(b.store.char('yuli').vitals.hp));
  b.store.patchVitals({ char: 'yuli', token: null }, minus(31));
  b.advance(FLUSH_MS);
  assert.deepEqual(b.requests('char:patch')[0].req, { id: 'yuli', set: minus(31) });
  b.server.send('delta', at(28));
  assert.equal(b.store.char('yuli').vitals.hp, 27, 'the GM took three: mine is still on its way');
  b.server.send('delta', at(27));
  assert.equal(b.store.char('yuli').vitals.hp, 27);
  b.store.patchVitals({ char: 'yuli', token: null }, minus(27));
  assert.equal(b.store.char('yuli').vitals.hp, 26, 'a press after it counts from there');
  b.requests('char:patch')[0].answer({ ok: true, rev: 3 });
  await settled();
  assert.deepEqual(shown, [30, 27, 27, 26, 26]);
  b.advance(FLUSH_MS);
  assert.deepEqual(b.requests('char:patch')[1].req, { id: 'yuli', set: minus(27) });
});

test('presses made without a link go as one step, and come on top of what the others did', async () => {
  const b = bench();
  b.join(gmSnapshot());
  b.server.disconnect();
  const target = { char: 'yuli', token: null };
  b.store.patchVitals(target, minus(31));
  b.store.patchVitals(target, minus(30));
  b.store.patchVitals(target, { counters: [{ op: 'set', id: 'ce', cur: 5, was: 6 }] });
  b.store.patchVitals(target, { counters: [{ op: 'set', id: 'ce', cur: 4, was: 5 }] });
  b.server.connect();
  b.server.send('snapshot', gmSnapshot({}, { chars: [yuliGm({ vitals: { ...VITALS, hp: 20 } })] }));
  assert.equal(b.store.char('yuli').vitals.hp, 18);
  assert.deepEqual(b.requests('char:patch').map((r) => r.req.set), [{ vitals: { hp: 29, was: { hp: 31 } }, counters: [{ op: 'set', id: 'ce', cur: 4, was: 6 }] }]);
});

for (const [name, made, scene] of [['made before the server fell', 30, 'example'], ['lost with the link', 31, 'example'], ['made, and the table went to another scene', 30, 'other']]) {
  test(`a step whose answer was lost, and a server started again; ${name}: it goes under its id, which the server knows, and shows once`, async () => {
    const b = bench();
    b.join(gmSnapshot({ worldEpoch: 'one' }));
    b.store.patchVitals({ char: 'yuli', token: null }, { ...minus(31) });
    b.advance(FLUSH_MS);
    b.server.disconnect();
    b.requests('char:patch')[0].answer({ ok: false, code: 'timeout' });
    await settled();
    b.server.connect();
    b.server.send('snapshot', gmSnapshot({ worldEpoch: 'two', scene }, at(made)));
    const [first, again] = b.requests('char:patch');
    assert.equal(again.rid, first.rid);
    assert.equal(b.store.char('yuli').vitals.hp, 30);
  });
}

test('the same server: a step whose answer was lost goes again under its id, and shows once', async () => {
  const b = bench();
  b.join(gmSnapshot({ worldEpoch: 'one' }));
  b.store.patchVitals({ char: 'yuli', token: null }, minus(31));
  b.advance(FLUSH_MS);
  b.server.disconnect();
  b.server.connect();
  b.server.send('snapshot', gmSnapshot({ worldEpoch: 'one' }, at(30)));
  const [first, again] = b.requests('char:patch');
  assert.equal(again.rid, first.rid);
  assert.equal(b.store.char('yuli').vitals.hp, 30);
});

test('unsent edits go out once after the snapshot; edits of a gone entity are dropped', async () => {
  const b = bench();
  b.join(gmSnapshot());
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.advance(FLUSH_MS);
  const lost = b.requests('char:patch')[0];
  b.server.disconnect();
  lost.answer({ ok: false, code: 'timeout' });
  await settled();
  b.store.patchChar('goblin', { name: 'Хобгоблин' });
  b.store.patchToken('t-gob1', { label: 'Вожак' });
  b.advance(FLUSH_MS * 5);
  assert.equal(b.requests().length, 1);

  b.server.connect();
  b.server.send('snapshot', gmSnapshot({}, { chars: [yuliGm()], tokens: [token('t-yuli', 'yuli')] }));
  assert.deepEqual(b.requests().slice(1).map((r) => [r.event, r.req]), [['char:patch', { id: 'yuli', set: { name: 'Игнатий' } }]]);
  assert.equal(b.requests()[1].rid, lost.rid, 'under the request id of the lost one: the server answers it once');
  assert.deepEqual(b.resent, [1]);
  assert.equal(b.store.pending('char', 'goblin'), false);
  assert.equal(b.store.pending('token', 't-gob1'), false);
  b.requests()[1].answer({ ok: true, rev: 5 });
  await settled();
  assert.equal(b.store.pending('char', 'yuli'), false);
  assert.deepEqual(b.rejected, []);
});

test('a reconnect with nothing unsent raises no toast', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.server.disconnect();
  b.join(playerSnapshot());
  assert.deepEqual(b.resent, []);
});

/** Аня's page while the link is down: hit points, a line of notes and a drop that never left. */
function editedOffline(world) {
  const b = bench();
  b.join(playerSnapshot({ worldEpoch: 'e1', world: 'w1' }));
  b.server.disconnect();
  b.store.patchVitals({ char: 'yuli', token: 't-yuli' }, { vitals: { hp: 3 } });
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.store.hold('t-yuli');
  b.store.drop('t-yuli', [9, 0, 9], 1);
  b.join(playerSnapshot(world));
  b.advance(FLUSH_MS * 3);
  return b;
}

test('the GM began the world anew while the link was down: moves and hit points of the old one do not rise in it, a name does', () => {
  const b = editedOffline({ worldEpoch: 'e2', world: 'w2' });
  assert.deepEqual(b.requests().map((r) => [r.event, r.req]), [['char:patch', { id: 'yuli', set: { name: 'Игнатий' } }]]);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.equal(b.store.char('yuli').vitals.hp, 31);
  assert.equal(b.store.pending('token', 't-yuli'), false);
  assert.deepEqual(b.begun, [true], 'and the screen says so, once');
});

test('the same world gets everything done offline, over a restart of the server too', () => {
  for (const world of [{ worldEpoch: 'e1', world: 'w1' }, { worldEpoch: 'e2', world: 'w1' }]) {
    const b = editedOffline(world);
    assert.equal(b.requests('token:move').length, 1, JSON.stringify(world));
    assert.ok(b.requests('char:patch').some((r) => r.req.set.vitals?.hp === 3), JSON.stringify(world));
    assert.deepEqual(b.begun, []);
  }
});

test('a snapshot of an earlier moment moves the figurines back: the return to the start, an earlier layout, a link that came back', () => {
  for (const world of [{ worldEpoch: 'e2', world: 'w2' }, { worldEpoch: 'e2', world: 'w1' }, { worldEpoch: 'e1', world: 'w1' }]) {
    const b = bench();
    b.join(playerSnapshot({ worldEpoch: 'e1', world: 'w1' }));
    b.server.send('token:move', { id: 't-mirra', p: [5, 0, 5], ry: 1, final: true });
    b.store.hold('t-yuli');
    b.store.drop('t-yuli', [9, 0, 9], 1);
    b.requests('token:move')[0].answer({ ok: true });
    assert.deepEqual(b.store.token('t-mirra').p, [5, 0, 5]);
    const seen = b.mark();
    b.server.send('snapshot', playerSnapshot(world));
    assert.deepEqual([b.store.token('t-yuli').p, b.store.token('t-mirra').p], [[1, 0, 1], [3, 0, 3]], JSON.stringify(world));
    assert.ok(b.has(seen(), 'tokens'), 'the figurines are told whole');
  }
});

test('a world begun anew with nothing waiting says nothing', () => {
  const b = bench();
  b.join(playerSnapshot({ world: '' }));
  b.server.send('snapshot', playerSnapshot({ world: 'w2' }));
  assert.deepEqual(b.begun, []);
});

// ── moving a figurine ───────────────────────────────────────────────────────

test('a held figurine keeps foreign moves out of the view; release shows where the server has it', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.hold('t-yuli');
  const seen = b.mark();
  b.server.send('token:move', { id: 't-yuli', p: [5, 0, 5], ry: 1, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.equal(b.has(seen(), 'moves', 't-yuli'), false);
  b.store.moveToken('t-yuli', [2, 0, 2], 0.5);
  assert.deepEqual(b.store.token('t-yuli').p, [2, 0, 2]);
  assert.equal(b.store.token('t-yuli').ry, 0.5);
  b.server.send('token:move', { id: 't-yuli', p: [6, 0, 6], ry: 1, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [2, 0, 2]);

  const after = b.mark();
  b.store.release('t-yuli');
  assert.deepEqual(b.store.token('t-yuli').p, [6, 0, 6]);
  assert.equal(b.store.token('t-yuli').ry, 1);
  assert.ok(b.has(after(), 'moves', 't-yuli'));
  b.server.send('token:move', { id: 't-yuli', p: [7, 0, 7], ry: 1, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [7, 0, 7], 'the hold is over');
});

test('release without a foreign move returns to the spot before the drag, and sends nothing', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [2, 0, 2], 0);
  b.advance(MOVE_MS * 0.5);
  b.store.moveToken('t-yuli', [2.5, 0, 2], 0);
  b.store.release('t-yuli');
  b.advance(MOVE_MS * 5);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.deepEqual(b.requests(), []);
  assert.equal(b.volatiles().length, 1, 'the first position went out, the one after it did not');
});

test('intermediate moves are volatile and at most every 120 ms; the final one is a request', () => {
  const b = bench();
  b.join(playerSnapshot());
  const start = b.clock.now;
  b.store.hold('t-yuli');
  const seen = b.mark();
  b.store.moveToken('t-yuli', [1.1, 0, 1], 0);
  b.advance(40);
  b.store.moveToken('t-yuli', [1.2, 0, 1], 0);
  b.advance(40);
  b.store.moveToken('t-yuli', [1.3, 0, 1], 0);
  b.advance(40);
  b.advance(10);
  b.store.moveToken('t-yuli', [1.4, 0, 1], 0);
  b.advance(20);
  b.store.drop('t-yuli', [1.5, 0, 1], 0.5);
  b.advance(MOVE_MS * 5);

  const moves = b.volatiles();
  assert.deepEqual(moves.map((m) => [m.event, m.req, m.at - start]), [
    ['token:move', { id: 't-yuli', p: [1.1, 0, 1], ry: 0, final: false }, 0],
    ['token:move', { id: 't-yuli', p: [1.3, 0, 1], ry: 0, final: false }, MOVE_MS],
  ]);
  assert.deepEqual(b.requests().map((r) => [r.event, r.req]), [['token:move', { id: 't-yuli', p: [1.5, 0, 1], ry: 0.5, final: true }]]);
  assert.deepEqual(b.store.token('t-yuli').p, [1.5, 0, 1]);
  assert.equal(b.store.token('t-yuli').ry, 0.5);
  assert.equal(seen().filter((c) => c.topic === 'moves' && c.ids.includes('t-yuli')).length, 5, 'four moves and the drop, each at once');
});

test('a server clock that steps back during a drag holds the next intermediate move for 120 ms, no longer', () => {
  const b = bench();
  b.join(playerSnapshot());
  const start = b.clock.now;
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [1.1, 0, 1], 0);
  // the first measurement of the server clock: this device was 3 s ahead
  b.skew.ms = -3000;
  b.advance(40);
  b.store.moveToken('t-yuli', [1.2, 0, 1], 0);
  b.advance(MOVE_MS);
  b.store.moveToken('t-yuli', [1.3, 0, 1], 0);
  b.advance(MOVE_MS);
  assert.deepEqual(b.volatiles().map((m) => [m.req.p, m.at - start]), [
    [[1.1, 0, 1], 0],
    [[1.2, 0, 1], 40 + MOVE_MS],
    [[1.3, 0, 1], 40 + 2 * MOVE_MS],
  ]);
});

test('a refused final move is reported and the correction moves the figurine back', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.hold('t-yuli');
  b.store.drop('t-yuli', [2, 0, 2], 0);
  b.requests('token:move')[0].answer({ ok: false, code: 'act' });
  await settled();
  assert.deepEqual(b.rejected, [{ what: 'token', id: 't-yuli', res: { ok: false, code: 'act' } }]);
  const seen = b.mark();
  b.server.send('token:move', { id: 't-yuli', p: [1, 0, 1], ry: 0, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.ok(b.has(seen(), 'moves', 't-yuli'));
});

test('a drop made offline goes out after the snapshot when the figurine may still be moved', () => {
  const cases = [
    { title: 'still there', table: {}, over: {}, sent: true },
    { title: 'removed meanwhile', table: { tokens: [token('t-mirra', 'mirra', { p: [3, 0, 3] })] }, over: {}, sent: false },
  ];
  for (const { title, table, over, sent } of cases) {
    const b = bench();
    b.join(playerSnapshot());
    b.server.disconnect();
    b.store.hold('t-yuli');
    b.store.drop('t-yuli', [3, 0, 3], 1);
    b.join(playerSnapshot(over, table));
    if (sent) {
      assert.deepEqual(b.requests().map((r) => [r.event, r.req]), [['token:move', { id: 't-yuli', p: [3, 0, 3], ry: 1, final: true }]], title);
      assert.deepEqual(b.store.token('t-yuli').p, [3, 0, 3], title);
      assert.deepEqual(b.resent, [1], title);
    } else {
      assert.deepEqual(b.requests(), [], title);
      assert.deepEqual(b.resent, [], title);
    }
    assert.equal(b.store.pending('token', 't-yuli'), false, title);
  }
});

test('a final move whose answer never came is sent again after the next snapshot', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.drop('t-yuli', [3, 0, 3], 1);
  b.requests()[0].answer({ ok: false, code: 'timeout' });
  await settled();
  assert.deepEqual(b.rejected, []);
  b.server.disconnect();
  b.join(playerSnapshot());
  assert.deepEqual(b.requests().map((r) => r.req), [
    { id: 't-yuli', p: [3, 0, 3], ry: 1, final: true },
    { id: 't-yuli', p: [3, 0, 3], ry: 1, final: true },
  ]);
  assert.ok(b.requests()[0].rid);
  assert.equal(b.requests()[1].rid, b.requests()[0].rid, 'under the request id of the lost one: the server moves it once');
});

test('an older final move that timed out does not undo a newer one', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.drop('t-yuli', [3, 0, 3], 1);
  b.store.drop('t-yuli', [4, 0, 4], 1);
  b.requests()[0].answer({ ok: false, code: 'timeout' });
  b.requests()[1].answer({ ok: true });
  await settled();
  b.server.disconnect();
  b.join(playerSnapshot());
  assert.equal(b.requests().length, 2, 'nothing is waiting for a resend');
});

test('a final move that timed out gives way to a newer place from the server: token:move, a delta, a cast', async () => {
  const newer = {
    'token:move': (b) => b.server.send('token:move', { id: 't-yuli', p: [9, 0, 9], ry: 2, final: true }),
    delta: (b) => b.server.send('delta', { tokens: [token('t-yuli', 'yuli', { p: [9, 0, 9], ry: 2, label: 'Сосуд' })] }),
    cast: (b) => b.server.send('cast', cast({ move: { from: [3, 0, 3], to: [9, 0, 9] }, face: 2 })),
  };
  for (const [title, arrive] of Object.entries(newer)) {
    const b = bench();
    b.join(playerSnapshot());
    b.store.drop('t-yuli', [3, 0, 3], 1);
    b.requests()[0].answer({ ok: false, code: 'timeout' });
    await settled();
    assert.equal(b.store.pending('token', 't-yuli'), true, title);
    const seen = b.mark();
    arrive(b);
    assert.equal(b.store.pending('token', 't-yuli'), false, title);
    assert.ok(b.has(seen(), 'pending', 't-yuli'), title);

    b.server.disconnect();
    b.join(playerSnapshot({}, { tokens: [token('t-yuli', 'yuli', { p: [9, 0, 9], ry: 2 }), token('t-mirra', 'mirra', { p: [3, 0, 3] })] }));
    b.advance(1_000);
    assert.equal(b.requests('token:move').length, 1, `${title}: the old spot does not go out again`);
    assert.deepEqual(b.store.token('t-yuli').p, [9, 0, 9], title);
    assert.equal(b.store.token('t-yuli').ry, 2, title);
    assert.deepEqual(b.resent, [], title);
  }
});

test('a final move overtaken before its answer came is not kept for the next snapshot', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.drop('t-yuli', [3, 0, 3], 1);
  b.server.send('token:move', { id: 't-yuli', p: [9, 0, 9], ry: 2, final: true });
  b.server.disconnect();
  b.requests()[0].answer({ ok: false, code: 'timeout' });
  await settled();
  assert.equal(b.store.pending('token', 't-yuli'), false);
  b.join(playerSnapshot({}, { tokens: [token('t-yuli', 'yuli', { p: [9, 0, 9], ry: 2 })] }));
  assert.equal(b.requests('token:move').length, 1);
  assert.deepEqual(b.store.token('t-yuli').p, [9, 0, 9]);
  assert.deepEqual(b.resent, []);
});

test('the server tells a figurine put down to the page that did it too: the later of two hands stays, in either order', async () => {
  const mine = { id: 't-yuli', p: [3, 0.25, 3], ry: 1, final: true };
  const theirs = { id: 't-yuli', p: [9, 0, 9], ry: 2, final: true };
  for (const [first, second, stays] of [[theirs, mine, [3, 0.25, 3]], [mine, theirs, [9, 0, 9]]]) {
    const b = bench();
    b.join(playerSnapshot());
    b.store.drop('t-yuli', [3, 0, 3], 1);
    b.server.send('token:move', first);
    b.server.send('token:move', second);
    b.requests()[0].answer({ ok: true });
    await settled();
    // its own spot comes back at the height the server gave it
    assert.deepEqual(b.store.token('t-yuli').p, stays);
  }
});

test('an older spot of this page told back while a newer one is on its way is not shown again', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.drop('t-yuli', [3, 0, 3], 1);
  b.store.drop('t-yuli', [4, 0, 4], 1);
  const seen = b.mark();
  b.server.send('token:move', { id: 't-yuli', p: [3, 0, 3], ry: 1, final: true });
  assert.deepEqual([b.store.token('t-yuli').p, seen().length], [[4, 0, 4], 0]);
  // another hand between the two is shown, and gives way to the newer spot of this page when that is told
  b.server.send('token:move', { id: 't-yuli', p: [9, 0, 9], ry: 2, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [9, 0, 9]);
  b.server.send('token:move', { id: 't-yuli', p: [4, 0, 4], ry: 1, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [4, 0, 4]);
  for (const r of b.requests('token:move')) r.answer({ ok: true });
  await settled();
  assert.deepEqual(b.store.token('t-yuli').p, [4, 0, 4]);
});

test('this page\'s spot comes back with the numbers the server rounded: it is known all the same', async () => {
  const b = bench();
  b.join(playerSnapshot());
  const heard = [];
  b.store.onMove((m) => heard.push(m));
  b.store.drop('t-yuli', [3.14159265, 0, 2.71828182], Math.PI / 4);
  b.store.drop('t-yuli', [4.33333333, 0, 4.66666666], -Math.PI / 3);
  b.server.send('token:move', { id: 't-yuli', p: [3.142, 0, 2.718], ry: 0.7854, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [4.33333333, 0, 4.66666666]);
  // a turn told as the same angle counted the other way round
  b.server.send('token:move', { id: 't-yuli', p: [4.333, 0, 4.667], ry: 5.236, final: true });
  assert.deepEqual([b.store.token('t-yuli').p, heard], [[4.333, 0, 4.667], []]);
  // and the newer one still goes again when its answer is lost with the link
  b.server.disconnect();
  for (const r of b.requests('token:move')) r.answer({ ok: false, code: 'timeout' });
  await settled();
  assert.equal(b.store.pending('token', 't-yuli'), true);
});

test('once a final move is answered, the same spot told is the move of another hand', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.drop('t-yuli', [3, 0, 3], 1);
  // a server that tells the mover nothing
  b.requests()[0].answer({ ok: true });
  await settled();
  b.store.drop('t-yuli', [4, 0, 4], 1);
  b.server.send('token:move', { id: 't-yuli', p: [3, 0, 3], ry: 1, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [3, 0, 3]);
});

test('a refused final move is reported also when the correction comes before the answer', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.drop('t-yuli', [2, 0, 2], 0);
  b.server.send('token:move', { id: 't-yuli', p: [1, 0, 1], ry: 0, final: true });
  b.requests('token:move')[0].answer({ ok: false, code: 'act' });
  await settled();
  assert.deepEqual(b.rejected, [{ what: 'token', id: 't-yuli', res: { ok: false, code: 'act' } }]);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
});

test('a timed-out final move waits for the next snapshot while nothing newer of that figurine arrives', async () => {
  const b = bench();
  b.join(gmSnapshot());
  b.store.drop('t-yuli', [3, 0, 3], 1);
  b.requests()[0].answer({ ok: false, code: 'timeout' });
  await settled();
  const gm = { ability: 'punch', audience: 'all', over: null, hidden: [] };
  b.server.send('token:move', { id: 't-mirra', p: [8, 0, 8], ry: 0, final: true });
  b.server.send('cast', cast({ id: 'c1', at: b.clock.now, committed: false, move: { from: [3, 0, 3], to: [4, 0, 4] }, gm }));
  b.server.send('cast', cast({ id: 'c2', at: b.clock.now, face: null, gm }));
  assert.equal(b.store.pending('token', 't-yuli'), true, 'another figurine, a dry cast and a cast that leaves the caster as it was');

  b.server.disconnect();
  b.join(gmSnapshot());
  assert.deepEqual(b.requests('token:move').map((r) => r.req), [
    { id: 't-yuli', p: [3, 0, 3], ry: 1, final: true },
    { id: 't-yuli', p: [3, 0, 3], ry: 1, final: true },
  ]);
  assert.deepEqual(b.store.token('t-yuli').p, [3, 0, 3]);
});

test('a figurine that goes while in hand ends the hold', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [2, 0, 2], 0);
  b.server.send('delta', { gone: { tokens: ['t-yuli'] } });
  assert.equal(b.store.token('t-yuli'), undefined);
  b.store.drop('t-yuli', [2, 0, 2], 0);
  assert.deepEqual(b.requests(), [], 'nothing to send for a figurine that is gone');
  b.server.send('delta', { tokens: [token('t-yuli', 'yuli', { p: [1, 0, 1] })] });
  b.server.send('token:move', { id: 't-yuli', p: [8, 0, 8], ry: 0, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [8, 0, 8]);
});

// ── local state ─────────────────────────────────────────────────────────────

test('the selection clears when its figurine goes', () => {
  const b = bench();
  b.join(playerSnapshot());
  const seen = b.mark();
  b.store.select('t-mirra');
  b.store.select('t-mirra');
  assert.equal(seen().filter((c) => c.topic === 'selection').length, 1, 'selecting the same figurine again changes nothing');
  b.server.send('delta', { gone: { tokens: ['t-mirra'] } });
  assert.equal(b.store.selection(), null);
  assert.equal(seen().filter((c) => c.topic === 'selection').length, 2);

  b.store.select('t-yuli');
  b.server.disconnect();
  b.join(playerSnapshot({}, { tokens: [token('t-mirra', 'mirra')] }));
  assert.equal(b.store.selection(), null, 'a snapshot without it clears it too');
});

test('activeCaster: the selection when it may cast, else the main character figurine', () => {
  const b = bench();
  b.join(playerSnapshot());
  assert.equal(b.store.activeCaster(), null);
  b.store.select('t-mirra');
  assert.equal(b.store.activeCaster(), null, 'a foreign figurine is no caster');
  b.store.setMainChar('yuli');
  assert.equal(b.store.activeCaster(), 't-yuli');
  b.store.select('t-yuli');
  assert.equal(b.store.activeCaster(), 't-yuli');
  b.store.select(null);
  assert.equal(b.store.activeCaster(), 't-yuli');
  b.server.send('delta', { gone: { tokens: ['t-yuli'] } });
  assert.equal(b.store.activeCaster(), null, 'the main character is not on the scene');

  const gm = bench();
  gm.join(gmSnapshot());
  assert.equal(gm.store.activeCaster(), null);
  gm.store.select('t-gob2');
  assert.equal(gm.store.activeCaster(), 't-gob2');
});

test('the main character is remembered per name and cleared when it is no longer owned', () => {
  const b = bench();
  b.prefs.set('dnd3d-char:аня', 'yuli');
  b.join(playerSnapshot());
  assert.equal(b.store.mainChar(), 'yuli');

  const seen = b.mark();
  b.store.setMainChar(null);
  assert.equal(b.prefs.get('dnd3d-char:аня'), null);
  b.store.setMainChar('yuli');
  assert.equal(b.prefs.get('dnd3d-char:аня'), 'yuli');
  assert.equal(seen().filter((c) => c.topic === 'selection').length, 2);

  b.server.disconnect();
  b.join(playerSnapshot({}, { chars: [{ ...card('yuli', 'Юлий'), owner: 'Боря' }, mirraCard()] }));
  assert.equal(b.store.mainChar(), null);
  assert.equal(b.prefs.get('dnd3d-char:аня'), null);
});

test('a deleted main character is forgotten at once', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.setMainChar('yuli');
  const seen = b.mark();
  b.server.send('delta', { gone: { chars: ['yuli'] } });
  assert.equal(b.store.mainChar(), null);
  assert.equal(b.prefs.get('dnd3d-char:аня'), null);
  assert.ok(b.has(seen(), 'selection'));
});

test('a main character given away mid-game is not played, and its record waits for the next snapshot', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.setMainChar('yuli');
  const seen = b.mark();
  b.server.send('delta', { chars: [{ ...card('yuli', 'Юлий'), owner: 'Боря' }] });
  assert.equal(b.store.mainChar(), null);
  assert.equal(b.store.activeCaster(), null);
  assert.ok(b.has(seen(), 'selection'));
  assert.equal(b.prefs.get('dnd3d-char:аня'), 'yuli');
  b.server.send('delta', { chars: [yuliSheet()] });
  assert.equal(b.store.mainChar(), 'yuli', 'given back before a reconnect, it is played again');
  b.server.send('delta', { chars: [{ ...card('yuli', 'Юлий'), owner: 'Боря' }] });
  b.server.disconnect();
  b.join(playerSnapshot({}, { chars: [{ ...card('yuli', 'Юлий'), owner: 'Боря' }, mirraCard()] }));
  assert.equal(b.prefs.get('dnd3d-char:аня'), null);
});

test('the GM and a spectator have no main character to remember', () => {
  const gm = bench();
  gm.join(gmSnapshot());
  gm.store.setMainChar('yuli');
  assert.equal(gm.store.mainChar(), null);
  assert.equal(gm.prefs.map.size, 0);
});

test('rename takes the new name, and the main character follows when the characters were carried', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.setMainChar('yuli');
  const pending = b.store.rename('Анна', true);
  assert.deepEqual(b.requests('rename')[0].req, { to: 'Анна', carry: true });
  // the server sends what changed before it answers
  b.server.send('delta', { chars: [yuliSheet({ owner: 'Анна', rev: 2 })] });
  assert.equal(b.store.mainChar(), 'yuli');
  b.requests('rename')[0].answer({ ok: true, name: 'Анна', carried: 1 });
  assert.deepEqual(await pending, { ok: true, name: 'Анна', carried: 1 });
  assert.deepEqual(b.store.me(), { role: 'player', name: 'Анна' });
  assert.equal(b.prefs.get('dnd3d-player-name'), 'Анна');
  assert.equal(b.tab.get('dnd3d-player-name'), 'Анна');
  assert.equal(b.prefs.get('dnd3d-char:анна'), 'yuli');
  assert.equal(b.store.mainChar(), 'yuli');
});

test('a rename tells the switches again for the new name: the flipped figurines are named', async () => {
  const b = bench();
  b.join(playerSnapshot());
  assert.equal(b.store.canAct('t-yuli'), true);
  assert.equal(b.store.renaming(), null);
  const heard = [];
  b.store.on(['settings', 'tokens'], (c) => heard.push(c));
  const pending = b.store.rename('Анна', true);
  assert.equal(b.store.renaming(), 'Анна', 'the name asked for, while the answer is on the way');
  // the server sends what changed before it answers: the character under the new name
  b.server.send('delta', { chars: [yuliSheet({ owner: 'Анна', rev: 2 })] });
  heard.length = 0;
  b.requests('rename')[0].answer({ ok: true, name: 'Анна', carried: 1 });
  await pending;
  assert.equal(b.store.renaming(), null);
  assert.equal(b.store.canAct('t-yuli'), true);
  assert.deepEqual(heard, [{ topic: 'settings' }, { topic: 'tokens', ids: ['t-yuli'] }]);

  const refused = bench();
  refused.join(playerSnapshot());
  const res = refused.store.rename('', true);
  refused.requests('rename')[0].answer({ ok: false, code: 'bad-input' });
  await res;
  assert.equal(refused.store.renaming(), null);
});

test('rename without carried characters leaves the stored choice under the old name', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.setMainChar('yuli');
  const pending = b.store.rename('Анна', true);
  // the characters stay with the old name, so this screen gets them as cards before the answer
  b.server.send('delta', { chars: [{ ...card('yuli', 'Юлий'), owner: 'Аня' }] });
  b.requests('rename')[0].answer({ ok: true, name: 'Анна', carried: 0 });
  await pending;
  assert.equal(b.prefs.get('dnd3d-char:аня'), 'yuli');
  assert.equal(b.prefs.get('dnd3d-char:анна'), null);
  assert.equal(b.store.mainChar(), null);

  const refused = bench();
  refused.join(playerSnapshot());
  const res = refused.store.rename('', true);
  refused.requests('rename')[0].answer({ ok: false, code: 'bad-input' });
  assert.deepEqual(await res, { ok: false, code: 'bad-input' });
  assert.deepEqual(refused.store.me(), { role: 'player', name: 'Аня' });
});

test('a rename sends what the former player typed under his name; what he has left is told as his, and the figurine is let go', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.select('t-yuli');
  b.store.patchChar('yuli', { notes: 'Сундук под третьей доской' });
  const seen = b.mark();
  const pending = b.store.rename('Боря', true);
  assert.deepEqual(b.requests().map((r) => r.event), ['char:patch', 'rename'], 'the edit first, while the name is still his');
  // typed while the server thinks: it waits for the answer to the one before
  b.store.patchChar('yuli', { notes: 'Сундук под третьей доской, ключ у трактирщика' });
  b.server.send('delta', { chars: [{ ...card('yuli', 'Юлий'), owner: 'Аня' }] });
  b.requests('rename')[0].answer({ ok: true, name: 'Боря', carried: 0 });
  await pending;
  assert.deepEqual(b.left, [[['Сундук под третьей доской, ключ у трактирщика'], false]]);
  assert.equal(b.store.selection(), null);
  assert.equal(b.has(seen(), 'me'), true);
  // the server refuses the first one only now: that is the former player's text too
  b.requests('char:patch')[0].answer({ ok: false, code: 'forbidden' });
  await settled();
  b.advance(FLUSH_MS * 5);
  assert.equal(b.requests('char:patch').length, 1, 'nothing of his goes under the new name');
  assert.deepEqual(b.lost, []);
  assert.deepEqual(b.left.at(-1), [['Сундук под третьей доской'], false]);
});

test('a rename that carries the characters, or the same name in another case, is the same person: nothing of his is taken away', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.select('t-yuli');
  const seen = b.mark();
  let pending = b.store.rename('АНЯ', true);
  b.requests('rename')[0].answer({ ok: true, name: 'АНЯ', carried: 0 });
  await pending;
  b.store.patchChar('yuli', { notes: 'Сундук под третьей доской' });
  b.advance(FLUSH_MS);
  pending = b.store.rename('Боря', true);
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.server.send('delta', { chars: [yuliSheet({ owner: 'Боря', rev: 2 })] });
  b.requests('rename').at(-1).answer({ ok: true, name: 'Боря', carried: 1 });
  await pending;
  assert.equal(b.has(seen(), 'me'), false);
  assert.equal(b.store.selection(), 't-yuli');
  b.advance(FLUSH_MS * 5);
  assert.equal(b.requests('char:patch').length, 2, 'what he typed meanwhile goes');
  b.requests('char:patch')[0].answer({ ok: false, code: 'forbidden' });
  await settled();
  assert.deepEqual(b.left, []);
  assert.deepEqual(b.lost, [[['Сундук под третьей доской'], 'forbidden']], 'his own text, shown at once');
});

test('a text that waits for a choice beside the server\'s is shown once more when its character goes', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.patchChar('yuli', { notes: 'Сундук под третьей доской' });
  b.advance(FLUSH_MS);
  b.requests('char:patch')[0].answer({ ok: false, code: 'conflict', current: 'другое' });
  await settled();
  assert.equal(b.store.conflict('yuli', 'notes').mine, 'Сундук под третьей доской');
  b.server.send('delta', { gone: { chars: ['yuli'], tokens: ['t-yuli'] } });
  assert.deepEqual(b.lost, [[['Сундук под третьей доской'], 'gone']]);
});

test('watching is remembered for the tab', () => {
  const b = bench();
  b.join(playerSnapshot());
  const seen = b.mark();
  assert.equal(b.store.watching(), false);
  b.store.setWatching(true);
  assert.equal(b.store.watching(), true);
  assert.equal(b.tab.get('dnd3d-watching'), '1');
  b.store.setWatching(false);
  assert.equal(b.store.watching(), false);
  assert.equal(b.tab.map.size, 0);
  assert.equal(seen().filter((c) => c.topic === 'selection').length, 2);
});

test('a snapshot that names another viewer forgets what this screen did', async () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.select('t-yuli');
  b.server.disconnect();
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.store.hold('t-yuli');
  b.store.drop('t-yuli', [3, 0, 3], 0);
  b.join(playerSnapshot({ you: { role: 'player', name: 'Боря' } }));
  b.advance(FLUSH_MS * 5);
  assert.deepEqual(b.requests(), []);
  assert.deepEqual(b.resent, []);
  assert.equal(b.store.selection(), null);
  assert.equal(b.store.char('yuli').name, 'Юлий');
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.equal(b.store.pending('char', 'yuli'), false);

  const same = bench();
  same.join(playerSnapshot());
  same.store.select('t-yuli');
  same.server.disconnect();
  same.join(playerSnapshot({ you: { role: 'player', name: 'аня' } }));
  assert.equal(same.store.selection(), 't-yuli', 'the same name in another case is the same viewer');
});

test('reset forgets what this screen did and keeps what the server sent', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.select('t-yuli');
  b.store.patchChar('yuli', { name: 'Игнатий' });
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [2, 0, 2], 0);
  const seen = b.mark();
  b.store.reset();
  assert.equal(b.store.selection(), null);
  assert.equal(b.store.char('yuli').name, 'Юлий');
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.equal(b.store.pending('char', 'yuli'), false);
  assert.ok(b.has(seen(), 'chars') && b.has(seen(), 'tokens') && b.has(seen(), 'selection') && b.has(seen(), 'pending'));
  const sent = b.calls.length;
  b.advance(FLUSH_MS * 5);
  assert.equal(b.calls.length, sent, 'the forgotten edit never goes out');
  b.server.send('token:move', { id: 't-yuli', p: [5, 0, 5], ry: 0, final: true });
  assert.deepEqual(b.store.token('t-yuli').p, [5, 0, 5], 'the hold is gone too');
});

// ── casts ───────────────────────────────────────────────────────────────────

test('a committed cast writes position and facing at its start and reports moves with snap', () => {
  const b = bench();
  b.join(playerSnapshot());
  const seen = b.mark();
  b.server.send('cast', cast({ move: { from: [1, 0, 1], to: [4, 0, 4] } }));
  b.advance(299);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.equal(b.has(seen(), 'moves', 't-yuli'), false);
  b.advance(1);
  assert.deepEqual(b.store.token('t-yuli').p, [4, 0, 4]);
  assert.equal(b.store.token('t-yuli').ry, 1.5);
  assert.deepEqual(seen().filter((c) => c.topic === 'moves'), [{ topic: 'moves', ids: ['t-yuli'], snap: true }]);
  assert.deepEqual(b.calls, [], 'the server committed it already');
});

test('a cast that only turns the caster leaves it where it stands', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.server.send('cast', cast({ face: -2 }));
  b.advance(300);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.equal(b.store.token('t-yuli').ry, -2);
});

test('a cast whose start has passed is applied at once', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.server.send('cast', cast({ at: b.clock.now - 50, move: { from: [1, 0, 1], to: [4, 0, 4] } }));
  assert.deepEqual(b.store.token('t-yuli').p, [4, 0, 4]);
});

test('a dry cast commits nothing', () => {
  const b = bench();
  b.join(gmSnapshot());
  b.server.send('cast', cast({ committed: false, move: { from: [1, 0, 1], to: [4, 0, 4] }, gm: { ability: 'punch', audience: 'all', over: null, hidden: [] } }));
  b.advance(1_000);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  assert.equal(b.store.token('t-yuli').ry, 0);
});

test('a cast commits at its start time, once; a GM-only one is committed too', () => {
  const b = bench();
  b.join(gmSnapshot());
  b.server.send('cast', cast({ move: { from: [1, 0, 1], to: [4, 0, 4] }, gm: { ability: 'punch', audience: 'all', over: null, hidden: [] } }));
  b.advance(299);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  b.advance(1);
  assert.deepEqual(b.store.token('t-yuli').p, [4, 0, 4]);
  b.server.send('cast', cast({ id: 'c2', at: b.clock.now + 300, move: { from: [4, 0, 4], to: [2, 0, 2] }, gm: { ability: 'punch', audience: 'gm', over: null, hidden: [] } }));
  b.advance(1_000);
  assert.deepEqual(b.store.token('t-yuli').p, [2, 0, 2], 'it was still committed');
});

test('a figurine in hand is not snapped; letting go puts it where the cast left it', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [2, 0, 2], 0);
  const seen = b.mark();
  b.server.send('cast', cast({ move: { from: [1, 0, 1], to: [4, 0, 4] } }));
  b.advance(300);
  assert.deepEqual(b.store.token('t-yuli').p, [2, 0, 2]);
  assert.equal(seen().some((c) => c.snap), false);
  b.store.release('t-yuli');
  assert.deepEqual(b.store.token('t-yuli').p, [4, 0, 4]);
  assert.equal(b.store.token('t-yuli').ry, 1.5);
});

test('a waiting commit gives way to a newer position: token:move, a delta, a snapshot, a drop', () => {
  const newer = {
    'token:move': (b) => b.server.send('token:move', { id: 't-yuli', p: [7, 0, 7], ry: 2, final: true }),
    delta: (b) => b.server.send('delta', { tokens: [token('t-yuli', 'yuli', { p: [7, 0, 7], ry: 2, label: 'Сосуд' })] }),
    snapshot: (b) => b.server.send('snapshot', playerSnapshot({}, { tokens: [token('t-yuli', 'yuli', { p: [7, 0, 7], ry: 2 })] })),
    drop: (b) => b.store.drop('t-yuli', [7, 0, 7], 2),
  };
  for (const [title, arrive] of Object.entries(newer)) {
    const b = bench();
    b.join(playerSnapshot());
    b.server.send('cast', cast({ move: { from: [1, 0, 1], to: [4, 0, 4] } }));
    b.advance(100);
    arrive(b);
    const seen = b.mark();
    b.advance(500);
    assert.deepEqual(b.store.token('t-yuli').p, [7, 0, 7], title);
    assert.equal(b.store.token('t-yuli').ry, 2, title);
    assert.equal(seen().some((c) => c.snap), false, title);
  }
});

test('a cast for another figurine keeps its commit when this one moves', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.server.send('cast', cast({ move: { from: [1, 0, 1], to: [4, 0, 4] } }));
  b.server.send('token:move', { id: 't-mirra', p: [8, 0, 8], ry: 0, final: true });
  b.advance(300);
  assert.deepEqual(b.store.token('t-yuli').p, [4, 0, 4]);
});

test('casts listed in a snapshot commit nothing', () => {
  const b = bench();
  b.server.connect();
  b.server.send('snapshot', playerSnapshot({ casts: [cast({ move: { from: [1, 0, 1], to: [4, 0, 4] } }), cast({ id: 'c0', at: b.clock.now - 100 })] }));
  b.advance(1_000);
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1]);
  b.server.send('cast', cast({ at: b.clock.now, move: { from: [1, 0, 1], to: [4, 0, 4] } }));
  assert.deepEqual(b.store.token('t-yuli').p, [1, 0, 1], 'a running cast the snapshot listed is not committed when it arrives again');
});

// ── reads ───────────────────────────────────────────────────────────────────

test('characters are sorted by name in Russian order', () => {
  const b = bench();
  b.join(playerSnapshot({}, { chars: [yuliSheet(), mirraCard(), card('aoi', 'Ада'), card('yo', 'Ёлкин'), card('eva', 'Ева'), card('zh', 'Жора')] }));
  assert.deepEqual(b.store.chars().map((c) => c.name), ['Ада', 'Ева', 'Ёлкин', 'Жора', 'Мирра', 'Юлий']);
});

test('derived reads for a player', () => {
  const b = bench();
  b.join(playerSnapshot());
  assert.equal(b.store.nameOf('t-yuli'), 'Юлий');
  assert.equal(b.store.nameOf('ghost'), '');
  assert.equal(b.store.charOf('t-mirra').id, 'mirra');
  assert.equal(b.store.charOf('ghost'), undefined);
  assert.deepEqual(b.store.tokensOf('yuli').map((t) => t.id), ['t-yuli']);
  assert.deepEqual(b.store.hpOf({ char: 'yuli', token: 't-yuli' }), { hp: 31, hpMax: 31, hpTemp: 0 });
  assert.deepEqual(b.store.hpOf({ char: 'mirra', token: 't-mirra' }), { hp: 20, hpMax: 28, hpTemp: 0 });
  assert.equal(b.store.hpOf({ char: 'ghost', token: null }), null);
  assert.deepEqual(b.store.countersOf({ char: 'yuli', token: null }), COUNTERS);
  assert.deepEqual(b.store.countersOf({ char: 'mirra', token: 't-mirra' }), []);
  assert.deepEqual(b.store.myChars().map((c) => c.id), ['yuli']);
  assert.deepEqual(b.store.freeChars().map((c) => c.id), ['nadya']);
  assert.deepEqual(b.store.abilities().map((a) => a.id), ['punch', 'kick']);
  assert.equal(b.store.ability('punch').name, 'Расходящийся кулак');
  assert.equal(b.store.ability('ghost'), undefined);
  assert.deepEqual(b.store.settings(), SWITCHES);
  assert.equal(b.store.campaign().title, 'Кампания');
  assert.deepEqual(b.store.problems(), []);
});

test('derived reads for the GM: a template figurine has its own numbers', () => {
  const b = bench();
  b.join(gmSnapshot());
  assert.equal(b.store.nameOf('t-gob1'), 'Гоблин 1');
  assert.deepEqual(b.store.hpOf({ char: 'goblin', token: 't-gob1' }), { hp: 7, hpMax: 7, hpTemp: 0 });
  assert.deepEqual(b.store.countersOf({ char: 'goblin', token: 't-gob2' }), GOBLIN_VITALS.counters);
  assert.deepEqual(b.store.myChars(), []);
  assert.deepEqual(b.store.tokensOf('goblin').map((t) => t.id), ['t-gob1', 't-gob2']);
});

test('what this viewer may do follows the views, the switches and the policy', () => {
  const b = bench();
  b.join(playerSnapshot());
  assert.equal(b.store.access('yuli'), 'full');
  assert.equal(b.store.access('mirra'), 'none');
  assert.equal(b.store.access('ghost'), 'none');
  assert.equal(b.store.canAct('t-yuli'), true);
  assert.equal(b.store.canAct('t-mirra'), false);
  assert.equal(b.store.canAct('ghost'), false);
  assert.equal(b.store.canCast('t-yuli'), true);
  assert.equal(b.store.canCast('t-mirra'), false);
  assert.equal(b.store.canEnter('yuli'), false, 'it is on the scene already');
  assert.equal(b.store.canClaim('nadya'), true);
  assert.equal(b.store.canClaim('mirra'), false);
  assert.equal(b.store.canClaim('ghost'), false);
  assert.equal(b.store.canCreate(), true);
  assert.equal(b.store.canUpload('image'), true);
  assert.equal(b.store.canUpload('model'), false);

  b.server.send('settings', { ...SWITCHES, lockSheets: true });
  assert.equal(b.store.access('yuli'), 'vitals');
  assert.equal(b.store.canAct('t-yuli'), true, 'the lock leaves the figurine to its owner');
  assert.equal(b.store.canCast('t-yuli'), true, 'the hotbar still acts for an own figurine: ownership');
  assert.equal(b.store.canCreate(), false);
  b.server.send('settings', SWITCHES);
  b.server.send('delta', { gone: { tokens: ['t-yuli'] } });
  assert.equal(b.store.canEnter('yuli'), true);

  const full = bench();
  full.join(playerSnapshot({}, {
    chars: [yuliSheet(), ...['a', 'b', 'c'].map((id) => ({ ...yuliSheet(), id, name: id })), card('nadya', 'Надя')],
  }));
  assert.equal(full.store.canClaim('nadya'), false, 'four owned is the limit');
  assert.equal(full.store.canCreate(), false);
});

test('on pause a player\'s figurine leaves his hand, goes back and sends nothing; the GM plays on', () => {
  const b = bench();
  b.join(playerSnapshot());
  const from = b.store.token('t-yuli').p;
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [9, 0, 9], 1);
  const changed = [];
  b.store.on('tokens', (c) => changed.push(...(c.ids ?? [])));
  b.server.send('settings', { ...SWITCHES, paused: true });
  assert.deepEqual(changed, ['t-yuli'], 'the layer of figurines hears whose hand is empty');
  assert.equal(b.store.canAct('t-yuli'), false);
  assert.equal(b.store.canCast('t-yuli'), true, 'its cells stay on the panel');
  // what the layer does with a drag it has to end
  b.store.drop('t-yuli', [9, 0, 9], 1);
  assert.deepEqual(b.store.token('t-yuli').p, from);
  assert.equal(b.requests('token:move').length, 0);
  b.server.send('delta', { gone: { tokens: ['t-yuli'] } });
  assert.equal(b.store.canEnter('yuli'), false);
  b.server.send('settings', { ...SWITCHES, paused: false });
  assert.equal(b.store.canEnter('yuli'), true);

  const gm = bench();
  gm.join(gmSnapshot({ settings: { ...SWITCHES, paused: true } }));
  assert.equal(gm.store.canAct('t-yuli'), true);
});

// ── requests ────────────────────────────────────────────────────────────────

test('requests go out as one object each and resolve with the ack', async () => {
  const b = bench();
  b.join(gmSnapshot());
  const cases = [
    [() => b.store.createChar({ kind: 'npc', name: 'Гоблин' }), 'char:create', { kind: 'npc', name: 'Гоблин' }, { ok: true, id: 'gob' }],
    [() => b.store.claimChar('mirra'), 'char:claim', { id: 'mirra' }, { ok: true }],
    [() => b.store.releaseChar('yuli'), 'char:release', { id: 'yuli' }, { ok: true }],
    [() => b.store.deleteChar('goblin'), 'char:delete', { id: 'goblin' }, { ok: false, code: 'not-found' }],
    [() => b.store.addTokens({ char: 'goblin', at: [[1, 0, 1]] }), 'token:add', { char: 'goblin', at: [[1, 0, 1]] }, { ok: true, ids: ['t9'] }],
    [() => b.store.removeTokens(['t-gob2']), 'token:remove', { ids: ['t-gob2'] }, { ok: true, removed: 1 }],
    [() => b.store.resolveFile('characters/yuli.json', 'restore'), 'file:resolve', { file: 'characters/yuli.json', action: 'restore' }, { ok: true }],
    [() => b.store.addCounter({ char: 'yuli', token: 't-yuli' }, 'Удача'), 'char:patch', { id: 'yuli', set: { counters: [{ op: 'add', name: 'Удача', cur: 0, max: null }] } }, { ok: true, rev: 3 }],
    [() => b.store.addCounter({ char: 'goblin', token: 't-gob1' }, 'Удача'), 'token:patch', { id: 't-gob1', counters: [{ op: 'add', name: 'Удача', cur: 0, max: null }] }, { ok: true, rev: 4 }],
  ];
  for (const [run, event, req, ack] of cases) {
    const pending = run();
    const call = b.requests().at(-1);
    assert.deepEqual([call.event, call.req], [event, req]);
    call.answer(ack);
    assert.deepEqual(await pending, ack, event);
  }
});

test('setSettings is fire and forget, and only while connected', () => {
  const b = bench();
  b.join(gmSnapshot());
  b.store.setSettings({ lockSheets: true });
  assert.deepEqual(b.volatiles().map((v) => [v.event, v.req]), [['settings', { lockSheets: true }]]);
  assert.equal(b.store.settings().lockSheets, false, 'not optimistic: the server broadcasts the result');
  b.server.send('settings', { ...SWITCHES, lockSheets: true });
  assert.equal(b.store.settings().lockSheets, true);
  b.server.disconnect();
  b.store.setSettings({ lockSheets: false });
  assert.equal(b.volatiles().length, 1);
});

test('notices go to onNotice; problems and the roster replace what was there', () => {
  const b = bench();
  b.join(gmSnapshot());
  const notice = { level: 'info', code: 'file-added', text: 'Новая способность: «Удар» (черновик)', file: 'abilities/punch.json' };
  b.server.send('notice', notice);
  assert.deepEqual(b.notices, [notice]);
  const problem = { file: 'abilities/x.json', kind: 'schema', level: 'error', issues: [], at: 1, entity: null, serving: 'nothing', pending: false, actions: [] };
  const seen = b.mark();
  b.server.send('problems', [problem]);
  b.server.send('roster', [{ name: 'Аня', screens: 2 }]);
  assert.deepEqual(b.store.problems(), [problem]);
  assert.deepEqual(b.store.roster(), [{ name: 'Аня', screens: 2 }]);
  assert.ok(b.has(seen(), 'problems') && b.has(seen(), 'roster'));
});

test('a listener hears the topics it asked for until it unsubscribes', () => {
  const b = bench();
  const heard = [];
  b.join(playerSnapshot());
  const off = b.store.on(['selection', 'abilities'], (c) => heard.push(c.topic));
  b.store.select('t-yuli');
  off();
  b.store.select(null);
  b.server.disconnect();
  assert.deepEqual(heard, ['selection']);
});

// ── one press of the GM ─────────────────────────────────────────────────────

test('the presses at lines with no answer yet: what has left before what waits; an ordinary step is none of them', async () => {
  const b = bench();
  b.join(gmSnapshot());
  const lines = () => b.store.unanswered().map((s) => s.split('@')[1]);
  const press = (line, token, hidden) => b.store.asStep(() => b.store.patchToken(token, { hidden }), line);
  b.store.patchToken('t-gob1', { label: 'Гоблин' });
  b.advance(FLUSH_MS);
  press('r-1', 't-gob1', true);
  press('r-2', 't-gob2', true);
  press(undefined, 't-mirra', true);
  assert.deepEqual(lines(), ['r-1', 'r-2']);
  b.advance(FLUSH_MS);
  assert.deepEqual(lines(), ['r-2', 'r-1'], 'the first waits behind an edit before it');
});

test('edits of one press go under one mark, a later press under another; an ordinary edit has none', () => {
  const b = bench();
  b.join(gmSnapshot());
  assert.equal(b.store.unsent(), false);
  b.store.asStep(() => {
    b.store.patchToken('t-gob1', { hidden: true });
    b.store.asStep(() => b.store.patchChar('yuli', { name: 'Игнатий' }));
  });
  assert.equal(b.store.unsent(), true);
  b.store.patchToken('t-mirra', { hidden: true });
  b.advance(FLUSH_MS);
  b.store.asStep(() => b.store.patchToken('t-gob2', { hidden: false }));
  b.advance(FLUSH_MS);
  const marks = b.requests().map((c) => c.req.step);
  assert.equal(marks.length, 4);
  const [one, two] = [...new Set(marks.filter((m) => m !== undefined))];
  assert.equal(marks.filter((m) => m === one).length, 2);
  assert.equal(marks.filter((m) => m === two).length, 1);
  assert.equal(marks.filter((m) => m === undefined).length, 1);
});

test('the hand gives a figurine back: where it was taken, but where the GM put it when he did meanwhile', () => {
  const walk = (between = () => {}) => {
    const b = bench();
    b.join(playerSnapshot());
    b.store.hold('t-yuli');
    b.store.moveToken('t-yuli', [2.5, 0, 1], 0);
    between(b);
    b.store.putBack('t-yuli', [1, 0, 1], 0);
    return [b.store.token('t-yuli').p, b.requests('token:move').map((r) => [r.req.p, r.req.final])];
  };
  assert.deepEqual(walk(), [[1, 0, 1], [[[1, 0, 1], true]]], 'nobody else had it: a final move to the start');
  const away = (b) => b.server.send('token:move', { id: 't-yuli', p: [9, 0, 9], ry: 0, final: true });
  assert.deepEqual(walk(away), [[9, 0, 9], [[[9, 0, 9], true]]], 'told again: a step of this hand may have crossed his move on the wire');
  assert.deepEqual(walk((b) => {
    away(b);
    b.advance(MOVE_MS * 2);
    b.store.moveToken('t-yuli', [4, 0, 1], 0);
  }), [[9, 0, 9], [[[9, 0, 9], true]]], 'a step that went out after it is taken back to where the GM put it');
  assert.deepEqual(walk((b) => {
    away(b);
    b.advance(MOVE_MS * 2);
    b.store.moveToken('t-yuli', [4, 0, 1], 0);
    b.server.send('delta', { tokens: [{ ...b.store.token('t-yuli'), rev: 9, p: [4, 0, 1] }] });
  }), [[9, 0, 9], [[[9, 0, 9], true]]], 'a delta that names this hand\'s own step does not hide where the GM put it');
  assert.deepEqual(walk((b) => b.server.send('token:move', { id: 't-yuli', p: [2.501, 0, 1], ry: 0, final: true })), [[1, 0, 1], [[[1, 0, 1], true]]], 'the server telling this hand\'s own spot is nobody else');
});

test('given back without a link: the return goes out after the snapshot only while the figurine stands where this hand left it', async () => {
  const back = async (at, cut) => {
    const b = bench();
    b.join(playerSnapshot());
    b.store.hold('t-yuli');
    b.store.moveToken('t-yuli', [2.5, 0, 1], 0);
    b.advance(MOVE_MS * 2);
    b.store.moveToken('t-yuli', [4, 0, 1], 0);
    if (cut) b.server.disconnect();
    b.store.putBack('t-yuli', [1, 0, 1], 0);
    if (!cut) {
      b.requests('token:move').at(-1).answer({ ok: false, code: 'timeout' });
      await settled();
      b.server.disconnect();
    }
    assert.equal(b.store.pending('token', 't-yuli'), true);
    const before = b.requests('token:move').length;
    const snap = playerSnapshot();
    b.join({ ...snap, table: { ...snap.table, tokens: snap.table.tokens.map((t) => (t.id === 't-yuli' ? { ...t, p: at } : t)) } });
    assert.equal(b.store.pending('token', 't-yuli'), false);
    return [b.store.token('t-yuli').p, b.requests('token:move').slice(before).map((r) => r.req.p)];
  };
  for (const cut of [true, false]) {
    assert.deepEqual(await back([4, 0, 1], cut), [[1, 0, 1], [[1, 0, 1]]], 'at the last step');
    assert.deepEqual(await back([2.5, 0, 1], cut), [[1, 0, 1], [[1, 0, 1]]], 'at the one before: the last was lost with the link');
    assert.deepEqual(await back([9, 0, 9], cut), [[9, 0, 9], []], 'the GM moved it meanwhile');
  }
});

test('a figurine whose character is another\'s now leaves the hand and sends nothing', () => {
  const b = bench();
  b.join(playerSnapshot());
  b.store.hold('t-yuli');
  b.store.moveToken('t-yuli', [2.5, 0, 1], 0);
  const was = b.store.char('yuli');
  b.server.send('delta', { chars: [{ view: 'card', rev: was.rev + 1, id: 'yuli', kind: 'pc', unique: true, owner: 'Кто-то', name: was.name, subtitle: '', portrait: null, look: was.look }] });
  assert.equal(b.store.canAct('t-yuli'), false);
  b.store.drop('t-yuli', [2.5, 0, 1], 0);
  assert.deepEqual([b.store.token('t-yuli').p, b.requests('token:move').length], [[1, 0, 1], 0]);
});
