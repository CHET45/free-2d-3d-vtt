// The store's side of the scene objects: the reducer, the two requests and the selectors of `objects.ts`.
// The store runs against a stand-in wire; the "server" pushes events with `send`.

import { PROTOCOL } from '../../../shared/protocol.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyMirror, reduce } from './mirror.ts';
import { cardOf, objectRows, roundsText, wearText } from './objects.ts';
import { createStore } from './store.ts';
import { viewV2 } from '../objects/view-kit.mjs';

const SWITCHES = { camLock: false, marks: false, lockSheets: false };
const CAMPAIGN = {
  title: 'Кампания',
  statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
  policy: { claims: true, playerCreate: true, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4 },
};
const TOPICS = ['phase', 'settings', 'campaign', 'chars', 'tokens', 'moves', 'abilities', 'roster', 'selection', 'pending', 'problems', 'turn', 'objects', 'env'];
const SEVEN = ['abilities', 'campaign', 'chars', 'problems', 'roster', 'settings', 'tokens'];
const EMPTY_HEAD = { block: true, undo: null, redo: null };

const BOX = { kind: 'shape', shape: { kind: 'box', w: 1, d: 1, h: 1 } };
const ZONE = { kind: 'zone', area: { shape: 'circle', r: 2 }, h: 1, look: 'fire', color: '#ff6600' };
const PIECE = { kind: 'piece' };
const WRECK = { at: 5, hpBefore: 10, colors: ['#888888'], pieces: [] };

/** What the game master gets for a record: the whole SceneObject. */
const gmObject = (id, body, over = {}) => viewV2({
  view: 'gm', rev: 1, wear: 0,
  id, body, tpl: null, base: null, name: id, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1,
  hidden: false, gone: false, solid: false, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false,
  aura: null, wreck: null, rounds: null, by: '', ability: null, cast: null, since: 1,
  ...over,
});
const publicObject = (id, body, over = {}) => viewV2({
  view: 'public', rev: 1, id, body, name: id, note: '', p: [0, 0, 0], ry: 0, s: 1,
  solid: false, walk: false, aura: null, wreck: null, rounds: null, by: '', since: 1, wear: 0,
  ...over,
});
const absent = (id, body = PIECE) => ({ view: 'absent', rev: 1, id, body });
const env = (objects, head = {}) => ({ block: true, undo: null, redo: null, objects, ...head });


function snapshot(table = {}, over = {}) {
  return {
    protocol: PROTOCOL, now: 1_000, scene: 'example', you: { role: 'gm', name: '' },
    reveals: [], props: [], settings: SWITCHES, roster: [], link: null,
    table: { campaign: CAMPAIGN, chars: [], tokens: [], abilities: [], ...table },
    casts: [], problems: [], fxCatalog: 0, ...over,
  };
}

function bench() {
  const handlers = new Map();
  const links = [];
  const calls = [];
  const link = { up: false };
  const wire = {
    connected: () => link.up,
    on: (event, fn) => {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    onLink: (fn) => links.push(fn),
    request: (event, req, ms) => {
      const call = { event, req, ms };
      calls.push(call);
      if (!link.up) return Promise.resolve({ ok: false, code: 'offline' });
      return new Promise((resolve) => {
        call.answer = resolve;
      });
    },
    volatile() {},
  };
  const memory = () => {
    const map = new Map();
    return { get: (k) => map.get(k) ?? null, set: (k, v) => (v === null ? map.delete(k) : map.set(k, v)) };
  };
  const store = createStore({
    wire, later: () => () => {}, now: () => 1_000, prefs: memory(), tab: memory(),
    onReject() {}, onResent() {}, onNotice() {},
  });
  const changes = [];
  store.on(TOPICS, (c) => changes.push(c));
  const server = {
    connect() {
      link.up = true;
      links.forEach((fn) => fn(true));
    },
    send(event, ...args) {
      (handlers.get(event) ?? []).forEach((fn) => fn(...args));
    },
  };
  const join = (snap) => {
    server.connect();
    server.send('snapshot', snap);
  };
  return { store, server, calls, changes, join };
}

const topics = (changes) => changes.map((c) => c.topic);

// ── the reducer ─────────────────────────────────────────────────────────────

test('an empty mirror holds no object and the head of a scene nobody touched', () => {
  const m = emptyMirror();
  assert.equal(m.objects.size, 0);
  assert.deepEqual(m.env, EMPTY_HEAD);
});

test('a snapshot without env keeps the seven topics and leaves the objects empty', () => {
  const m = emptyMirror();
  const changes = reduce(m, { type: 'snapshot', snapshot: snapshot() });
  assert.deepEqual(topics(changes).sort(), SEVEN);
  assert.equal(m.objects.size, 0);
  assert.deepEqual(m.env, EMPTY_HEAD);
});

test('a snapshot with env replaces the objects in the order sent and the head, and reports both topics whole', () => {
  const m = emptyMirror();
  const a = gmObject('a', BOX);
  const b = gmObject('b', ZONE);
  const undo = { seq: 4, label: 'перенос «a»' };
  const changes = reduce(m, { type: 'snapshot', snapshot: snapshot({ env: env([b, a], { block: false, undo }) }) });
  assert.deepEqual([...m.objects.keys()], ['b', 'a']);
  assert.equal(m.objects.get('a'), a);
  assert.deepEqual(m.env, { block: false, undo, redo: null });
  assert.equal('objects' in m.env, false);
  assert.ok(changes.some((c) => c.topic === 'objects' && !c.ids));
  assert.ok(changes.some((c) => c.topic === 'env' && !c.ids));
});

test('a snapshot reports the topics when the mirror held something before, and empties it', () => {
  const m = emptyMirror();
  reduce(m, { type: 'snapshot', snapshot: snapshot({ env: env([gmObject('a', BOX)]) }) });
  const changes = reduce(m, { type: 'snapshot', snapshot: snapshot() });
  assert.ok(topics(changes).includes('objects'));
  assert.ok(topics(changes).includes('env'));
  assert.equal(m.objects.size, 0);
  assert.deepEqual(m.env, EMPTY_HEAD);
});

test('a snapshot whose env holds only a switched-off head still counts as holding something', () => {
  const m = emptyMirror();
  const changes = reduce(m, { type: 'snapshot', snapshot: snapshot({ env: env([], { block: false }) }) });
  assert.ok(topics(changes).includes('objects'));
  assert.ok(topics(changes).includes('env'));
  assert.deepEqual(m.env, { block: false, undo: null, redo: null });
});

test('a delta upserts objects: a known one keeps its place, a new one comes last, the topic names both', () => {
  const m = emptyMirror();
  reduce(m, { type: 'snapshot', snapshot: snapshot({ env: env([gmObject('a', BOX), gmObject('b', BOX)]) }) });
  const moved = gmObject('a', BOX, { rev: 2, p: [1, 0, 0] });
  const changes = reduce(m, { type: 'delta', delta: { objects: [moved, gmObject('c', ZONE)] } });
  assert.deepEqual(changes, [{ topic: 'objects', ids: ['a', 'c'] }]);
  assert.deepEqual([...m.objects.keys()], ['a', 'b', 'c']);
  assert.equal(m.objects.get('a'), moved);
});

test('a delta deletes gone objects; an id the mirror does not hold is not reported', () => {
  const m = emptyMirror();
  reduce(m, { type: 'snapshot', snapshot: snapshot({ env: env([gmObject('a', BOX), gmObject('b', BOX)]) }) });
  const changes = reduce(m, { type: 'delta', delta: { gone: { objects: ['a', 'nope'] } } });
  assert.deepEqual(changes, [{ topic: 'objects', ids: ['a'] }]);
  assert.deepEqual([...m.objects.keys()], ['b']);
});

test('a delta with env replaces the head and reports the topic env', () => {
  const m = emptyMirror();
  reduce(m, { type: 'snapshot', snapshot: snapshot() });
  const head = { block: false, undo: { seq: 2, label: 'шаг' }, redo: { seq: 2, label: 'другой' } };
  const changes = reduce(m, { type: 'delta', delta: { env: head } });
  assert.deepEqual(changes, [{ topic: 'env' }]);
  assert.deepEqual(m.env, head);
});

test('a delta without the new members reports neither objects nor env', () => {
  const m = emptyMirror();
  reduce(m, { type: 'snapshot', snapshot: snapshot({ env: env([gmObject('a', BOX)]) }) });
  const changes = reduce(m, { type: 'delta', delta: { campaign: CAMPAIGN } });
  assert.deepEqual(topics(changes), ['campaign']);
  assert.equal(m.objects.size, 1);
});

test('objects come after the figurines, the head after every collection, the fight last', () => {
  const m = emptyMirror();
  reduce(m, { type: 'snapshot', snapshot: snapshot({ env: env([gmObject('a', BOX)]) }) });
  const changes = reduce(m, {
    type: 'delta',
    delta: {
      objects: [gmObject('b', BOX)],
      gone: { objects: ['a'] },
      env: { block: false, undo: null, redo: null },
      turn: { round: 2 },
    },
  });
  assert.deepEqual(topics(changes), ['objects', 'env', 'turn']);
  assert.deepEqual(changes[0].ids, ['b', 'a']);
});

// ── the store ───────────────────────────────────────────────────────────────

test('the store reads the objects in the order the server sent them, one object, and the head', () => {
  const b = bench();
  const a = gmObject('a', BOX);
  const z = gmObject('z', ZONE);
  b.join(snapshot({ env: env([z, a], { block: false }) }));
  assert.deepEqual(b.store.objects().map((o) => o.id), ['z', 'a']);
  assert.equal(b.store.object('a'), a);
  assert.equal(b.store.object('nope'), undefined);
  assert.deepEqual(b.store.env(), { block: false, undo: null, redo: null });
  b.server.send('delta', { objects: [gmObject('n', BOX)], env: EMPTY_HEAD });
  assert.deepEqual(b.store.objects().map((o) => o.id), ['z', 'a', 'n']);
  assert.deepEqual(b.store.env(), EMPTY_HEAD);
  assert.ok(b.changes.some((c) => c.topic === 'objects' && c.ids?.includes('n')));
  assert.ok(b.changes.some((c) => c.topic === 'env'));
});

test('both requests answer offline without touching the wire before the snapshot', async () => {
  const b = bench();
  assert.deepEqual(await b.store.objectSet({ kind: 'block', on: false }), { ok: false, code: 'offline' });
  assert.deepEqual(await b.store.objectLib({ kind: 'list' }), { ok: false, code: 'offline' });
  b.server.connect();
  assert.equal(b.store.phase(), 'syncing');
  assert.deepEqual(await b.store.objectSet({ kind: 'undo', seq: 1 }), { ok: false, code: 'offline' });
  assert.deepEqual(await b.store.objectLib({ kind: 'list' }), { ok: false, code: 'offline' });
  assert.equal(b.calls.length, 0);
});

test('both requests answer offline without touching the wire on a page of another protocol', async () => {
  const b = bench();
  b.join(snapshot({}, { protocol: 999 }));
  assert.equal(b.store.phase(), 'stale');
  assert.deepEqual(await b.store.objectSet({ kind: 'block', on: true }), { ok: false, code: 'offline' });
  assert.deepEqual(await b.store.objectLib({ kind: 'list' }), { ok: false, code: 'offline' });
  assert.equal(b.calls.length, 0);
});

test('a ready page sends object:set and object:lib with the op and hands back the answer, changing nothing itself', async () => {
  const b = bench();
  b.join(snapshot());
  const op = { kind: 'remove', ids: ['a'] };
  const set = b.store.objectSet(op);
  assert.equal(b.calls.length, 1);
  assert.equal(b.calls[0].event, 'object:set');
  assert.deepEqual(b.calls[0].req, { op });
  const before = b.changes.length;
  b.calls[0].answer({ ok: true, ids: [] });
  assert.deepEqual(await set, { ok: true, ids: [] });
  assert.equal(b.changes.length, before);

  const lib = b.store.objectLib({ kind: 'remove', id: 'stol' });
  assert.equal(b.calls[1].event, 'object:lib');
  assert.deepEqual(b.calls[1].req, { op: { kind: 'remove', id: 'stol' } });
  b.calls[1].answer({ ok: true, items: [], issues: [] });
  assert.deepEqual(await lib, { ok: true, items: [], issues: [] });
});

// ── the selectors ───────────────────────────────────────────────────────────

/** What the GM page reduces ctx.pieces.list() to; a side's frame fits when it is [0, 0, 0]. */
const piece = (key, kind, over = {}) => ({
  key, kind, name: `Кусок ${key}`, hp: 0, tough: 0,
  fits: (body) => body.kind === 'piece' && (body.frame === undefined || body.frame.every((v) => v === 0)),
  ...over,
});
const PIECES = [
  piece('locker', 'thing', { name: 'Шкафчик', hp: 12, tough: 3 }),
  piece('desk', 'thing', { name: 'Парта', hp: 8 }),
  piece('wall-n', 'wall', { name: 'Северная стена', hp: 40 }),
  piece('floor', 'floor', { name: 'Пол' }),
];

function gmStore(objects, turn) {
  const b = bench();
  b.join(snapshot({ env: env(objects), ...(turn ? { turn } : {}) }));
  return b.store;
}

test('objectRows joins the records, in the store order, with the untouched pieces after them', () => {
  const s = gmStore([
    gmObject('box1', BOX, { name: 'Ящик', hp: 3, hpMax: 10, wear: 2, tough: 1, hidden: true }),
    gmObject('fire', ZONE, { name: 'Огонь' }),
    gmObject('locker', PIECE, { name: 'Шкафчик', hp: 0, hpMax: 12, tough: 3, wreck: WRECK, wear: 2 }),
    gmObject('wall-n', { kind: 'piece', frame: [0, 0, 0] }, { name: 'Северная стена', hp: 40, hpMax: 40 }),
  ]);
  const rows = objectRows(s, PIECES);
  assert.deepEqual(rows.map((r) => r.id), ['box1', 'fire', 'locker', 'wall-n', 'desk', 'floor']);
  assert.deepEqual(rows.map((r) => r.kind), ['placed', 'zone', 'thing', 'wall', 'thing', 'floor']);
  assert.deepEqual(rows[0], {
    id: 'box1', stored: true, kind: 'placed', name: 'Ящик', hp: { hp: 3, hpMax: 10 }, tough: 1, wear: 2,
    hidden: true, gone: false, destroyed: false, orphan: false,
  });
  assert.equal(rows[1].hp, null);
  assert.equal(rows[2].destroyed, true);
  assert.deepEqual(rows[2].hp, { hp: 0, hpMax: 12 });
  assert.equal(rows[3].orphan, false);
  assert.ok(rows.every((r) => r.stored === (r.id !== 'desk' && r.id !== 'floor')));
});

test('an untouched scene piece is a row with stored false and the hit points of its sheet', () => {
  const rows = objectRows(gmStore([]), PIECES);
  assert.deepEqual(rows.find((r) => r.id === 'locker'), {
    id: 'locker', stored: false, kind: 'thing', name: 'Шкафчик', hp: { hp: 12, hpMax: 12 }, tough: 3, wear: 0,
    hidden: false, gone: false, destroyed: false, orphan: false,
  });
  assert.equal(rows.find((r) => r.id === 'floor').hp, null);
  assert.deepEqual(rows.map((r) => r.id), ['locker', 'desk', 'wall-n', 'floor']);
});

test('a record whose key the build does not have, or whose side stands elsewhere, is an orphan', () => {
  const s = gmStore([
    gmObject('old-shelf', PIECE, { name: 'Полка' }),
    gmObject('old-wall', { kind: 'piece', frame: [1, 2, 0.5] }, { name: 'Стена' }),
    gmObject('wall-n', { kind: 'piece', frame: [3, 0, 0] }, { name: 'Северная стена' }),
  ]);
  const rows = objectRows(s, PIECES);
  const by = (id) => rows.find((r) => r.id === id);
  assert.equal(by('old-shelf').orphan, true);
  assert.equal(by('old-shelf').kind, 'thing');
  assert.equal(by('old-wall').orphan, true);
  assert.equal(by('old-wall').kind, 'wall');
  assert.equal(by('wall-n').orphan, true);
  assert.equal(by('wall-n').stored, true);
  assert.equal(rows.filter((r) => r.id === 'wall-n').length, 1);
});

test('objectRows reads a player\'s mirror without throwing: no hit points, flags from the view', () => {
  const b = bench();
  b.join(snapshot({
    env: env([
      publicObject('fire', ZONE, { name: 'Огонь', wear: 1 }),
      publicObject('desk', PIECE, { name: 'Парта', wreck: { at: 5, colors: [], pieces: [] } }),
      absent('locker'),
    ]),
  }, { you: { role: 'player', name: 'Аня' } }));
  const rows = objectRows(b.store, PIECES);
  const by = (id) => rows.find((r) => r.id === id);
  assert.deepEqual(by('fire'), {
    id: 'fire', stored: true, kind: 'zone', name: 'Огонь', hp: null, tough: 0, wear: 1,
    hidden: false, gone: false, destroyed: false, orphan: false,
  });
  assert.equal(by('desk').destroyed, true);
  assert.equal(by('locker').gone, true);
  assert.equal(by('locker').name, 'Шкафчик');
  assert.equal(by('locker').hp, null);
});

test('wearText and roundsText', () => {
  assert.equal(wearText(0, false), '');
  assert.equal(wearText(1, false), 'Повреждено');
  assert.equal(wearText(2, false), 'Сильно повреждено');
  assert.equal(wearText(0, true), 'Разрушено');
  assert.equal(wearText(2, true), 'Разрушено');
  assert.equal(roundsText({ traits: {} }), '');
  assert.equal(roundsText({ traits: { lasting: { left: 2, of: 3 } } }), 'осталось раундов: 2');
});

test('cardOf gives what the public card shows for an object, a zone and a piece without a record', () => {
  const b = bench();
  b.join(snapshot({
    env: env([
      publicObject('fire', ZONE, { name: 'Огонь', note: 'Жарко', by: 'Аня', rounds: { left: 2, of: 3 } }),
      publicObject('smoke', ZONE, { name: 'Дым' }),
      publicObject('desk', PIECE, { name: 'Парта', note: 'Старая', wear: 1 }),
      publicObject('crate', BOX, { name: 'Ящик', wreck: { at: 5, colors: [], pieces: [] }, by: 'Боря' }),
      absent('locker'),
    ]),
  }, { you: { role: 'player', name: 'Аня' } }));
  const s = b.store;
  assert.deepEqual(cardOf(s, 'fire'), { title: 'Огонь', kind: 'zone', note: 'Жарко', state: '', by: 'от: Аня', rounds: 'осталось раундов: 2', inside: '' });
  assert.deepEqual(cardOf(s, 'smoke'), { title: 'Дым', kind: 'zone', note: '', state: '', by: '', rounds: '', inside: '' });
  assert.deepEqual(cardOf(s, 'desk'), { title: 'Парта', kind: 'object', note: 'Старая', state: 'Повреждено', by: '', rounds: '', inside: '' });
  assert.deepEqual(cardOf(s, 'crate'), { title: 'Ящик', kind: 'object', note: '', state: 'Разрушено', by: '', rounds: '', inside: '' });
  assert.equal(cardOf(s, 'locker'), null);
  assert.equal(cardOf(s, 'locker', { name: 'Шкафчик', note: '' }), null);
  assert.equal(cardOf(s, 'nope'), null);
  assert.deepEqual(cardOf(s, 'chair', { name: 'Стул', note: 'Шатается' }), { title: 'Стул', kind: 'object', note: 'Шатается', state: '', by: '', rounds: '', inside: '' });
});

test('cardOf on the GM page reads the record, hidden or not', () => {
  const s = gmStore([gmObject('box1', BOX, { name: 'Ящик', note: 'Тяжёлый', hidden: true, hp: 4, hpMax: 10, wear: 2, gmNotes: 'внутри ключ' })]);
  assert.deepEqual(cardOf(s, 'box1'), { title: 'Ящик', kind: 'object', note: 'Тяжёлый', state: 'Сильно повреждено', by: '', rounds: '', inside: '' });
});
