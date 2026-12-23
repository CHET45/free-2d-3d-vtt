// A figurine's states and act in the page's state: the store sends them as one request and changes nothing before the
// server's change comes back with the stamped start; the mirror takes them from a delta like any member of a token.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROTOCOL } from '../../../shared/protocol.ts';
import { createStore } from './store.ts';

const SWITCHES = { camLock: false, marks: false, lockSheets: false };
const CAMPAIGN = {
  title: 'Кампания',
  statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
  policy: { claims: true, playerCreate: true, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4 },
};
const token = (id, over = {}) => ({ rev: 1, id, char: 'yuli', p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...over });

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
  store.on('tokens', (c) => seen.push(c));
  const send = (event, ...args) => (handlers.get(event) ?? []).forEach((fn) => fn(...args));
  const patches = () => calls.filter((c) => c.event === 'token:patch');
  return { store, send, patches, seen };
}


test('rigToken sends the states and the act as one token:patch and guesses nothing', () => {
  const b = storeBench();
  void b.store.rigToken('t1', { states: [{ id: 'held' }], act: { id: 'strike', target: { token: 't2' } } });
  assert.deepEqual(b.patches(), [{ kind: 'request', event: 'token:patch', req: { id: 't1', states: [{ id: 'held' }], act: { id: 'strike', target: { token: 't2' } } } }]);
  assert.equal('states' in b.store.token('t1'), false, 'nothing is guessed: the server stamps the start');
  assert.deepEqual(b.seen, []);
  void b.store.rigToken('t1', { act: null });
  assert.deepEqual(b.patches()[1].req, { id: 't1', act: null });
  void b.store.rigToken('t1', { states: [] });
  assert.deepEqual(b.patches()[2].req, { id: 't1', states: [] });
});

test('the server\'s change brings the states and the stamped act into the store; a later one takes them away', () => {
  const b = storeBench();
  b.send('delta', { tokens: [token('t1', { rev: 2, states: [{ id: 'glow', n: 2 }], act: { id: 'wave', t0: 1_000_500 } })] });
  assert.deepEqual(b.store.token('t1').states, [{ id: 'glow', n: 2 }]);
  assert.deepEqual(b.store.token('t1').act, { id: 'wave', t0: 1_000_500 });
  assert.ok(b.seen.some((c) => c.ids?.includes('t1')));
  b.send('delta', { tokens: [token('t1', { rev: 3 })] });
  assert.equal('states' in b.store.token('t1'), false);
  assert.equal('act' in b.store.token('t1'), false);
});

test('rigToken for a figurine this page does not hold is refused without a request', async () => {
  const b = storeBench();
  assert.deepEqual(await b.store.rigToken('nobody', { act: null }), { ok: false, code: 'not-found' });
  assert.deepEqual(b.patches(), []);
});
