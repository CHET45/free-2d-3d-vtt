// A move with a path in the page's state: the mirror takes the path the server stamped, the store sends one and lets
// the server's move bring it back, and any other change of the place ends it.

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
const SEGS = [
  { kind: 'run', points: [[0, 0, 0], [4, 0, 0]], up: [0, 1, 0] },
  { kind: 'climb', points: [[4, 0, 0], [4, 3, 0]], up: [-1, 0, 0] },
];
const PATH = { t0: 5_000, dur: 2_000, segs: SEGS };
const pathMove = (over = {}) => ({ id: 't1', p: [4, 3, 0], ry: 1, up: [-1, 0, 0], path: PATH, final: true, ...over });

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

test('a move with a path takes the end and the path and reports a move; the same move again reports nothing', () => {
  const m = mirrorWith(token('t1'));
  assert.deepEqual(reduce(m, { type: 'token:move', move: pathMove() }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.deepEqual(m.tokens.get('t1').path, PATH);
  assert.deepEqual(m.tokens.get('t1').p, [4, 3, 0]);
  assert.deepEqual(reduce(m, { type: 'token:move', move: pathMove({ path: { t0: 5_000, dur: 2_000, segs: structuredClone(SEGS) } }) }), []);
});

test('a later path to the same end is a new move: it starts at another moment', () => {
  const m = mirrorWith(token('t1'));
  reduce(m, { type: 'token:move', move: pathMove() });
  assert.deepEqual(reduce(m, { type: 'token:move', move: pathMove({ path: { ...PATH, t0: 9_000 } }) }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.equal(m.tokens.get('t1').path.t0, 9_000);
});

test('a move without a path after one takes it away, even to the same place', () => {
  const m = mirrorWith(token('t1'));
  reduce(m, { type: 'token:move', move: pathMove() });
  assert.deepEqual(reduce(m, { type: 'token:move', move: { id: 't1', p: [4, 3, 0], ry: 1, up: [-1, 0, 0], final: true } }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.equal('path' in m.tokens.get('t1'), false);
});

test('a delta that brings the same path moves nothing; a snapshot brings the path of a figurine mid-way', () => {
  const m = mirrorWith(token('t1'));
  reduce(m, { type: 'token:move', move: pathMove() });
  const same = token('t1', { p: [4, 3, 0], ry: 1, up: [-1, 0, 0], path: structuredClone(PATH), label: 'Рин у стены', rev: 2 });
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [same] } }), [{ topic: 'tokens', ids: ['t1'] }]);
  const fresh = mirrorWith(token('t1', { p: [4, 3, 0], up: [-1, 0, 0], path: PATH }));
  assert.deepEqual(fresh.tokens.get('t1').path, PATH);
});

test('the figurine in hand keeps its place and takes no path', () => {
  const m = mirrorWith(token('t1'));
  assert.deepEqual(reduce(m, { type: 'token:move', move: pathMove() }, new Set(['t1'])), []);
  assert.equal('path' in m.tokens.get('t1'), false);
});

// ── the store ───────────────────────────────────────────────────────────────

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
  (handlers.get('snapshot') ?? []).forEach((fn) => fn({
    protocol: PROTOCOL, now, scene: 'example', you: { role: 'gm', name: '' }, reveals: [], props: [], settings: SWITCHES, roster: [],
    link: null, table: { campaign: CAMPAIGN, chars: [], tokens: [token('t1')], abilities: [] }, casts: [], problems: [], fxCatalog: 0,
  }));
  const seen = [];
  store.on('moves', (c) => seen.push(c));
  const send = (event, ...args) => (handlers.get(event) ?? []).forEach((fn) => fn(...args));
  const moves = () => calls.filter((c) => c.event === 'token:move').map((c) => c);
  return { store, send, moves, seen };
}

test('movePath sends one final move with the way and the pace, and waits for the server to say when it starts', () => {
  const b = storeBench();
  void b.store.movePath('t1', SEGS, 3);
  assert.deepEqual(b.moves(), [{ kind: 'request', event: 'token:move', req: { id: 't1', p: [4, 3, 0], final: true, path: { segs: SEGS, speed: 3 } } }]);
  assert.deepEqual(b.store.token('t1').p, [0, 0, 0], 'nothing is guessed: the server stamps the start');
  assert.deepEqual(b.seen, []);
  void b.store.movePath('t1', SEGS);
  assert.deepEqual(b.moves()[1].req.path, { segs: SEGS }, 'without a pace the server takes its own');
  b.send('token:move', pathMove());
  assert.deepEqual(b.store.token('t1').path, PATH);
  assert.deepEqual(b.seen.at(-1), { topic: 'moves', ids: ['t1'] });
});

test('a drop or a cast after a path ends it on this screen at once', () => {
  const b = storeBench();
  b.send('token:move', pathMove());
  b.store.drop('t1', [4, 3, 0], 0.5);
  assert.equal('path' in b.store.token('t1'), false);
  assert.deepEqual(b.store.token('t1').up, [-1, 0, 0], 'the drop keeps the surface, as a turn does');
  b.send('token:move', pathMove({ path: { ...PATH, t0: 6_000 } }));
  b.send('cast', {
    id: 'c1', at: 1_000_000, dur: 1, seed: 1, by: '', name: 'x', icon: { glyph: '*', color: '#ffffff' }, kind: 'point', area: null,
    caster: { token: 't1', p: [4, 3, 0], ry: 0, h: 1.7, r: 0.3 }, targets: [], picked: false, point: [4, 0, 4], face: 1, move: null,
    committed: true, fx: { blocks: [] },
  });
  assert.equal('path' in b.store.token('t1'), false);
});
