// The travel of a rig's frame along a path: feet, the segment's own normal, the facing in its plane, the rest of the
// segment and the start of the next, the grips of a swing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playRigPath } from './rig-path.ts';

const near = (a, b, eps = 1e-9) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < eps), `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

/** 4 m along the floor, 3 m up a wall facing −X, then 2 m across the ceiling. */
const ROUTE = [
  { kind: 'run', points: [[0, 0, 0], [2, 0, 0], [4, 0, 0]], up: [0, 1, 0] },
  { kind: 'climb', points: [[4, 0, 0], [4, 3, 0]], up: [-1, 0, 0] },
  { kind: 'ceiling', points: [[4, 3, 0], [2, 3, 0]], up: [0, -1, 0] },
];

test('on the first segment: the feet, its normal, the facing along the piece, the rest and the next start ahead', () => {
  const at = playRigPath(ROUTE, 1, 5);
  near(at.feet, [1, 0, 0]);
  near(at.up, [0, 1, 0]);
  near(at.forward, [1, 0, 0]);
  assert.equal(at.done, false);
  assert.equal(at.travel.kind, 'run');
  assert.equal(at.travel.distance, 1);
  assert.equal(at.travel.progress, 0.25);
  assert.equal(at.travel.speed, 5);
  assert.deepEqual(at.travel.ahead, [[2, 0, 0], [4, 0, 0], [4, 3, 0]]);
  assert.equal(at.travel.nextKind, 'climb');
  assert.deepEqual(at.travel.nextUp, [-1, 0, 0]);
  assert.deepEqual(at.travel.holds, []);
});

test('up a wall the normal is the wall\'s and the facing goes up it; on the ceiling it is the ceiling\'s', () => {
  const wall = playRigPath(ROUTE, 5.5, 5);
  near(wall.feet, [4, 1.5, 0]);
  near(wall.up, [-1, 0, 0]);
  near(wall.forward, [0, 1, 0]);
  assert.equal(wall.travel.kind, 'climb');
  assert.equal(wall.travel.progress, 0.5);
  const ceiling = playRigPath(ROUTE, 8, 5);
  near(ceiling.feet, [3, 3, 0]);
  near(ceiling.up, [0, -1, 0]);
  near(ceiling.forward, [-1, 0, 0]);
  assert.equal(ceiling.travel.nextKind, null);
  assert.equal(ceiling.travel.nextUp, null);
});

test('past the end the rig stands at the last point with no travel', () => {
  const end = playRigPath(ROUTE, 99, 5);
  assert.equal(end.done, true);
  assert.equal(end.travel, null);
  near(end.feet, [2, 3, 0]);
  near(end.up, [0, -1, 0]);
});

test('a drop straight down keeps the facing it had; a swing holds the grips of its current link only', () => {
  const drop = playRigPath([
    { kind: 'run', points: [[0, 2, 0], [0, 2, 1]], up: [0, 1, 0] },
    { kind: 'drop', points: [[0, 2, 1], [0, 0, 1]], up: [0, 1, 0] },
  ], 2, 4);
  near(drop.forward, [0, 0, 1]);
  assert.equal(drop.travel.kind, 'drop');
  const swing = playRigPath([
    { kind: 'swing', points: [[0, 3, 0], [2, 3, 0], [4, 3, 0]], up: [0, -1, 0], holds: [[2, 3, 0], [4, 3, 0]] },
  ], 1, 4);
  assert.deepEqual(swing.travel.holds, [[2, 3, 0]]);
  const second = playRigPath([
    { kind: 'swing', points: [[0, 3, 0], [2, 3, 0], [4, 3, 0]], up: [0, -1, 0], holds: [[2, 3, 0], [4, 3, 0]] },
  ], 3, 4);
  assert.deepEqual(second.travel.holds, [[2, 3, 0], [4, 3, 0]]);
});

test('nothing it returns is shared with the path', () => {
  const at = playRigPath(ROUTE, 1, 5);
  at.travel.ahead[0][0] = 99;
  at.up[1] = 7;
  assert.deepEqual(ROUTE[0].points[1], [2, 0, 0]);
  assert.deepEqual(ROUTE[0].up, [0, 1, 0]);
});
