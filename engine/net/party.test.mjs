// engine/net/party.test.mjs
// Where the figurines that came with the table stand round the entrance of a scene of code.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachParty, spotsRound } from './party.ts';

const apart = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const field = { floor: (p) => [p[0], 0, p[2]], open: () => true };
/** A wall along x = 1, whole: a way across it is shut. */
const walled = { floor: field.floor, open: (a, b) => (a[0] - 1) * (b[0] - 1) > 0 };

test('the party stands beside each other, the first on the entrance itself', () => {
  const spots = spotsRound([5, 0, 5], [1, 1, 1, 1, 1], [], field);
  assert.deepEqual(spots[0], [5, 0, 5]);
  spots.forEach((a, i) => spots.slice(i + 1).forEach((b) => assert.ok(apart(a, b) > 0.89, `${a} ${b}`)));
});

test('whoever stands at the entrance keeps his place, and a large one gets more room', () => {
  const [big, small] = spotsRound([0, 0, 0], [3, 1], [{ p: [0, 0, 0], size: 1 }], field);
  assert.ok(apart(big, [0, 0, 0]) >= 1.79);
  assert.ok(apart(big, small) >= 1.79);
});

test('nobody stands in a wall, behind it, over a pit or on another storey', () => {
  const pit = { floor: (p) => (p[2] < 0 ? [p[0], -3, p[2]] : p[2] > 2 ? null : [p[0], 0.2, p[2]]), open: walled.open };
  const spots = spotsRound([0, 0, 0], Array(8).fill(1), [], pit);
  assert.equal(new Set(spots.map(String)).size, 8);
  for (const [x, y, z] of spots) assert.ok(x <= 1 - 0.35 && y === 0.2 && z >= 0 && z <= 2, `${x} ${y} ${z}`);
});

test('where nothing will do they still stand apart', () => {
  const spots = spotsRound([0, 0, 0], [1, 1, 1], [], { floor: () => null, open: () => false });
  assert.equal(new Set(spots.map(String)).size, 3);
});

test('the page answers for its own scene alone, the hidden ones last', () => {
  let heard;
  const sent = [];
  const socket = { on: (_e, fn) => { heard = fn; }, emit: (...a) => sent.push(a) };
  attachParty({ spawnPoint: () => ({ x: 2, y: 0, z: 2 }) }, socket, 'inn', field);
  const table = { chars: [{ id: 'a' }, { id: 'b', look: { scale: 1 } }], tokens: [{ char: 'x', p: [2, 0, 2], hidden: true }] };
  heard({ scene: 'inn', table });
  heard({ scene: 'harbour', table, party: [{ char: 'a' }] });
  assert.deepEqual(sent, []);
  heard({ scene: 'inn', table, party: [{ char: 'a', hidden: true }, { char: 'b' }] });
  assert.equal(sent[0][0], 'party:land');
  assert.deepEqual(sent[0][1].to.map((x) => x.char), ['b', 'a']);
  assert.deepEqual(sent[0][1].to[0].p, [2, 0, 2], 'a hidden figurine moves nobody aside');
});

test('a player’s page counts the spots of the whole party and sends those of his own', () => {
  const page = (own, tokens = []) => {
    let heard;
    const sent = [];
    attachParty({ spawnPoint: () => ({ x: 2, y: 0, z: 2 }) }, { on: (_e, fn) => { heard = fn; }, emit: (_e, req) => sent.push(...req.to) }, 'inn', field);
    const party = ['a', 'b', 'c'].filter((id) => !tokens.some((t) => t.char === id)).map((char) => ({ char }));
    heard({ scene: 'inn', party, table: { chars: ['a', 'b', 'c'].map((id) => ({ id, view: own.includes(id) ? 'sheet' : 'card' })), tokens } });
    return sent;
  };
  const all = ['a', 'b', 'c'].map((id) => page([id])[0]);
  assert.deepEqual(all.map((x) => x.char), ['a', 'b', 'c']);
  assert.equal(new Set(all.map((x) => String(x.p))).size, 3, 'pages that come at once choose apart');
  assert.deepEqual(page(['b'], [all[2]]), [all[1]], 'and the same after another came');
  assert.deepEqual(page([]), []);
});
