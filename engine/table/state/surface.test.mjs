// The surface of a figurine in the page's mirror: a move message that carries up, one that does not, and the
// figurine in hand that keeps what the hand says.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROTOCOL } from '../../../shared/protocol.ts';
import { emptyMirror, reduce } from './mirror.ts';
import { createStore } from './store.ts';

const SWITCHES = { camLock: false, marks: false, lockSheets: false };
const CAMPAIGN = {
  title: 'Кампания',
  statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
  policy: { claims: true, playerCreate: true, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4 },
};
const token = (id, over = {}) => ({ rev: 1, id, char: 'yuli', p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...over });

function mirrorWith(...tokens) {
  const m = emptyMirror();
  reduce(m, {
    type: 'snapshot',
    snapshot: {
      protocol: PROTOCOL, now: 1_000, scene: 'example', you: { role: 'gm' }, reveals: [], props: [], settings: SWITCHES, roster: [], link: null,
      table: { campaign: CAMPAIGN, chars: [], tokens, abilities: [] }, casts: [], problems: [], fxCatalog: 0,
    },
  });
  return m;
}

test('a move onto a wall takes up and reports a move; the same move again reports nothing', () => {
  const m = mirrorWith(token('t1'));
  const move = { id: 't1', p: [4.9, 1.4, 2], ry: 0.5, up: [-1, 0, 0], final: true };
  assert.deepEqual(reduce(m, { type: 'token:move', move }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.deepEqual(m.tokens.get('t1').up, [-1, 0, 0]);
  assert.deepEqual(reduce(m, { type: 'token:move', move }), []);
});

test('a move without up is a move to a floor: the up member goes', () => {
  const m = mirrorWith(token('t1', { p: [2, 3, 2], up: [0, -1, 0] }));
  assert.deepEqual(reduce(m, { type: 'token:move', move: { id: 't1', p: [2, 3, 2], ry: 0, final: true } }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.equal('up' in m.tokens.get('t1'), false);
});

test('a delta that changes only the surface is a move, not a new token', () => {
  const m = mirrorWith(token('t1', { p: [1, 0, 1] }));
  const changes = reduce(m, { type: 'delta', delta: { tokens: [token('t1', { p: [1, 0, 1], up: [0, 0, 1], rev: 1 })] } });
  assert.deepEqual(changes, [{ topic: 'moves', ids: ['t1'] }]);
});

test('the figurine in hand keeps its surface whatever the server says', () => {
  const m = mirrorWith(token('t1', { p: [1, 0, 1] }));
  const held = new Set(['t1']);
  assert.deepEqual(reduce(m, { type: 'token:move', move: { id: 't1', p: [1, 0, 1], ry: 0, up: [1, 0, 0], final: true } }, held), []);
  assert.equal('up' in m.tokens.get('t1'), false);
  reduce(m, { type: 'delta', delta: { tokens: [token('t1', { p: [5, 5, 5], up: [1, 0, 0], rev: 2 })] } }, held);
  assert.equal('up' in m.tokens.get('t1'), false);
  assert.deepEqual(m.tokens.get('t1').p, [1, 0, 1]);
});

// ── the store: the surface a figurine is dropped on ─────────────────────────

function storeBench() {
  let now = 1_000_000;
  const calls = [];
  const handlers = new Map();
  const links = [];
  const link = { up: false };
  const wire = {
    connected: () => link.up,
    on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    onLink: (fn) => links.push(fn),
    request: (event, req) => {
      calls.push({ kind: 'request', event, req });
      return new Promise(() => {});
    },
    volatile: (event, req) => calls.push({ kind: 'volatile', event, req }),
  };
  const memory = () => {
    const map = new Map();
    return { get: (k) => map.get(k) ?? null, set: (k, v) => (v === null ? map.delete(k) : map.set(k, v)) };
  };
  const store = createStore({
    wire, later: () => () => {}, now: () => now, prefs: memory(), tab: memory(), onReject() {}, onResent() {}, onNotice() {},
  });
  link.up = true;
  links.forEach((fn) => fn(true));
  const tokens = [token('t1', { p: [1, 0, 1] }), token('t2', { p: [2, 3, 2], up: [0, -1, 0] })];
  (handlers.get('snapshot') ?? []).forEach((fn) => fn({
    protocol: PROTOCOL, now, scene: 'example', you: { role: 'gm', name: '' }, reveals: [], props: [], settings: SWITCHES, roster: [],
    link: null, table: { campaign: CAMPAIGN, chars: [], tokens, abilities: [] }, casts: [], problems: [], fxCatalog: 0,
  }));
  const send = (event, ...args) => (handlers.get(event) ?? []).forEach((fn) => fn(...args));
  const moves = () => calls.filter((c) => c.event === 'token:move').map((c) => c.req);
  return { store, send, moves, tick: (ms) => (now += ms) };
}

test('a drop onto a wall writes up into the figurine at once and sends it with the move', () => {
  const b = storeBench();
  b.store.drop('t1', [4.9, 1.4, 2], 0.5, [-1, 0, 0]);
  assert.deepEqual(b.store.token('t1').up, [-1, 0, 0]);
  const { rid, ...sent } = b.moves().at(-1);
  assert.ok(rid);
  assert.deepEqual(sent, { id: 't1', p: [4.9, 1.4, 2], ry: 0.5, up: [-1, 0, 0], final: true });
});

test('a drop without up keeps the surface (a turn on the ceiling); a drop with +Y puts it on the floor', () => {
  const b = storeBench();
  b.store.drop('t2', [2, 3, 2], 1);
  assert.deepEqual(b.store.token('t2').up, [0, -1, 0]);
  assert.equal('up' in b.moves().at(-1), false);
  b.store.drop('t2', [2, 0, 2], 1, [0, 1, 0]);
  assert.equal('up' in b.store.token('t2'), false);
  assert.deepEqual(b.moves().at(-1).up, [0, 1, 0]);
});

test('the figurine in hand shows the hand\'s surface, streams it, and a release brings back the server\'s', () => {
  const b = storeBench();
  b.store.hold('t2');
  b.store.moveToken('t2', [3, 0, 3], 0, [0, 1, 0]);
  assert.equal('up' in b.store.token('t2'), false);
  assert.deepEqual(b.moves().at(-1), { id: 't2', p: [3, 0, 3], ry: 0, up: [0, 1, 0], final: false });
  b.send('token:move', { id: 't2', p: [2, 3.1, 2], ry: 0, up: [0, -1, 0], final: true });
  b.store.release('t2');
  assert.deepEqual(b.store.token('t2').up, [0, -1, 0]);
  assert.deepEqual(b.store.token('t2').p, [2, 3.1, 2]);
});

test('a cast that relocates the caster puts it on the floor; one that only turns it keeps the ceiling', () => {
  const b = storeBench();
  const ev = (over) => ({
    id: `c${over.n}`, at: 1_000_000, dur: 1, seed: 1, by: '', name: 'x', icon: { glyph: '*', color: '#ffffff' }, kind: 'point', area: null,
    caster: { token: 't2', p: [2, 3, 2], ry: 0, h: 1.7, r: 0.3 }, targets: [], picked: false, point: [4, 0, 4], face: 1, move: null,
    committed: true, fx: { blocks: [] }, ...over,
  });
  b.send('cast', ev({ n: 1 }));
  assert.deepEqual(b.store.token('t2').up, [0, -1, 0]);
  b.send('cast', ev({ n: 2, move: { from: [2, 3, 2], to: [4, 0, 4] } }));
  assert.equal('up' in b.store.token('t2'), false);
});
