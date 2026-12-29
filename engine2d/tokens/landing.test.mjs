// Where a figurine a player asks for at a spot stands: its cell, a free one beside it when somebody is there, the floor asked for.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { landing2d } from './landing.ts';

const table = (tokens, grid = {}) => ({
  ctx: { map: { grid: { step: 1.5, offset: [0, 0], show: true, snap: true, ...grid } }, size: { w: 30, h: 15 }, floors: { of: (y) => (y >= 4 ? 1 : 0) } },
  store: { tokens: () => tokens.map((p, i) => ({ id: String(i), p })), charOf: () => ({ look: { scale: 1 } }) },
});
const char = { look: { scale: 1 } };

test('on its cell; beside whoever stands there on the same floor', () => {
  assert.deepEqual(landing2d(table([]), char, [10, 0, 7]), [9.75, 0, 6.75]);
  assert.deepEqual(landing2d(table([[9.75, 4, 6.75]]), char, [10, 0, 7]), [9.75, 0, 6.75]);
  const [x, y, z] = landing2d(table([[9.75, 0, 6.75]]), char, [10, 0, 7]);
  assert.equal(y, 0);
  assert.ok(Math.abs(Math.hypot(x - 9.75, z - 6.75) - 1.5) < 1e-6);
});

test('without cells right where it was asked for, inside the map', () => {
  assert.deepEqual(landing2d(table([], { snap: false }), char, [10.1, 0, 7.2]), [10.1, 0, 7.2]);
  assert.deepEqual(landing2d(table([], { snap: false }), char, [30.4, 0, 7.2]), [30, 0, 7.2]);
});
