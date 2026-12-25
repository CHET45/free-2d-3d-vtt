// How far a figurine went in this round, as one page counts it for the ring of its speed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_WAY, wayOf } from '../../../shared/diagonal.ts';
import { WALL_GAP, createStrideLog, reachLeft, reachOutline, speedRing } from './stride.ts';

test('the first spot seen in a round counts nothing; each settled move adds its straight way along the floor', () => {
  const log = createStrideLog();
  log.settle('a', [0, 0, 0], 3);
  assert.equal(log.spent('a', 3).line, 0);
  log.settle('a', [3, 0, 4], 3);
  assert.equal(log.spent('a', 3).line, 5);
  // up a stair: the floor distance only, as the read-out of a drag measures it
  log.settle('a', [3, 2, 0], 3);
  assert.equal(log.spent('a', 3).line, 9);
});

test('a new round starts from nothing at the spot where the figurine stands', () => {
  const log = createStrideLog();
  log.settle('a', [0, 0, 0], 1);
  log.settle('a', [6, 0, 0], 1);
  assert.equal(log.spent('a', 2).line, 0);
  log.settle('a', [6, 0, 2], 2);
  assert.equal(log.spent('a', 2).line, 2);
  // «Назад» to the round before also starts afresh: the page does not keep old rounds
  assert.equal(log.spent('a', 1).line, 0);
});

test('a spot taken without counting (a snapshot, a reconnect) moves the start but keeps what was spent', () => {
  const log = createStrideLog();
  log.settle('a', [0, 0, 0], 1);
  log.settle('a', [2, 0, 0], 1);
  log.place('a', [10, 0, 0], 1);
  assert.equal(log.spent('a', 1).line, 2);
  log.settle('a', [11, 0, 0], 1);
  assert.equal(log.spent('a', 1).line, 3);
  assert.deepEqual(log.last('a'), [11, 0, 0]);
});

test('a forgotten figurine starts again from nothing', () => {
  const log = createStrideLog();
  log.settle('a', [0, 0, 0], 1);
  log.settle('a', [4, 0, 0], 1);
  log.forget('a');
  assert.equal(log.spent('a', 1).line, 0);
  assert.equal(log.last('a'), null);
});

test('what is left of the speed in metres never goes below zero', () => {
  // 30 ft = 9.144 m
  assert.ok(Math.abs(reachLeft(30, 0) - 9.144) < 1e-9);
  assert.ok(Math.abs(reachLeft(30, 4) - 5.144) < 1e-9);
  assert.equal(reachLeft(30, 20), 0);
  assert.equal(reachLeft(0, 0), 0);
});

test('the ring of a drag is drawn from where it was taken; its read-out says what is left or how far over', () => {
  // 30 ft, nothing spent, 3 m dragged
  const r = speedRing(30, NO_WAY, wayOf(3, 0));
  assert.ok(Math.abs(r.left - 9.144) < 1e-9);
  assert.equal(r.over, false);
  assert.equal(r.text, 'осталось 6,1 м (20,2 фт)');
  // 6 m spent before, 5 m now: over by 1.856 m
  const o = speedRing(30, wayOf(6, 0), wayOf(5, 0));
  assert.equal(o.over, true);
  assert.equal(o.text, 'сверх скорости на 1,9 м (6,1 фт)');
  // standing: the whole of what is left
  assert.equal(speedRing(30, NO_WAY, NO_WAY).text, 'осталось 9,1 м (30,0 фт)');
});

test('another rule of diagonals: six cells along one are left, over or just enough, and the second step in turn costs two', () => {
  const [six, one] = [wayOf(9, 9), wayOf(1.5, 1.5)];
  const over = (['straight', 'one', 'alternate'] as const).map((rule) => speedRing(30, NO_WAY, six, { rule, step: 1.5 }).over);
  assert.deepEqual(over, [true, false, true]);
  const turn = { rule: 'alternate', step: 1.5 } as const;
  assert.match(speedRing(30, NO_WAY, one, turn).text, /7,6 м/);
  assert.match(speedRing(30, one, one, turn).text, /4,6 м/);
  assert.ok(Math.abs(speedRing(30, NO_WAY, NO_WAY, { rule: 'one', step: 1.5 }).reach(Math.SQRT1_2, Math.SQRT1_2) - 9.144 * Math.SQRT2) < 1e-9, 'a square');
});

test('the reach is cut in each direction at the first wall, a little short of it', () => {
  // a wall along x = 2 to the east; nothing elsewhere
  const wallAt = (dx, dz, r) => (dx > 1e-9 ? Math.min(r + 1, 2 / dx) : Infinity);
  const radii = reachOutline(() => 5, 4, wallAt);
  assert.equal(radii.length, 4);
  // the directions go round from +X: east, north (+Z), west, south
  assert.ok(Math.abs(radii[0] - (2 - WALL_GAP)) < 1e-6);
  assert.equal(radii[1], 5);
  assert.equal(radii[2], 5);
  assert.equal(radii[3], 5);
});

test('a wall right at the feet leaves no reach that way, never a negative one', () => {
  const radii = reachOutline(() => 5, 2, () => 0.01);
  assert.deepEqual([...radii], [0, 0]);
});
