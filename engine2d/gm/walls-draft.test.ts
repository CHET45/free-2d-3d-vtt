import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAP_WALLS } from '../../shared/map2d.ts';
import type { MapWall } from '../../shared/map2d.ts';
import { addRoom, addWall, asDoor, asLow, cellMiddle, cutDoor, dropWall, keptDoor, secretDoor, wallAt, wallEnd, wholeWall } from './walls-draft.ts';

const grid = { step: 1.5, offset: [0, 0] as [number, number], show: true, snap: true };
const at = (walls: MapWall[], x: number, z: number, free = false) => wallEnd(walls, [], [x, z], { grid, w: 30, h: 15, reach: 0.4, free });
const LONG: MapWall[] = [{ a: [0, 3], b: [9, 3] }];

test('an end lands on an end that is there, then on the grid and between its lines, and with Alt where the pointer is', () => {
  assert.deepEqual(at([], 2.9, 4.4), [3, 4.5]);
  assert.deepEqual(at([], 2.3, 40), [2.25, 15]);
  assert.deepEqual(at([], 2.31, 4.44, true), [2.31, 4.44]);
  assert.deepEqual(at([{ a: [0, 0], b: [2.4, 4.1] }], 2.2, 4.2), [2.4, 4.1]);
  assert.deepEqual(at([{ a: [0, 0], b: [2.4, 4.1] }], 2.2, 4.2, true), [2.4, 4.1], 'a room closes with Alt too');
});

test('an end is pulled only from near by, each way by itself: straight on from the line in hand, in line with other ends', () => {
  const by = (walls: MapWall[], ends: [number, number][], x: number, z: number) => wallEnd(walls, ends, [x, z], { grid, w: 30, h: 15, reach: 0.1, free: false });
  assert.deepEqual(by([], [], 2.65, 4.45), [2.65, 4.5]);
  assert.deepEqual(by([], [[2.6, 1]], 2.65, 4.68), [2.6, 4.68]);
  assert.deepEqual(by([{ a: [2.6, 1], b: [7.1, 1] }], [], 7.05, 4.68), [7.1, 4.68]);
});

test('a wall is added once, and not for a double click', () => {
  assert.equal(addWall(LONG, [1, 1], [1, 1]), LONG);
  assert.equal(addWall(LONG, [9, 3], [0, 3]), LONG);
  assert.equal(addWall(LONG, [9, 3], [9, 6]).length, 2);
});

test('a door is cut into a wall wherever its two clicks fall', () => {
  assert.equal(wallAt(LONG, [4, 3.2], 0.5), 0);
  assert.equal(wallAt(LONG, [4, 4], 0.5), -1);
  const cut = cutDoor(LONG, 0, [6, 3.1], [4.5, 2.9]);
  assert.ok(cut);
  const door = cut.walls[cut.at];
  assert.deepEqual([door.a, door.b], [[4.5, 3], [6, 3]]);
  assert.match(door.door ?? '', /^door-[a-z0-9]+$/);
  assert.deepEqual(cut.walls.filter((w) => !w.door), [{ a: [0, 3], b: [4.5, 3] }, { a: [6, 3], b: [9, 3] }]);
  assert.equal(cutDoor(LONG, 0, [0, 3], [1.5, 3])?.walls.length, 2, 'at the end of the wall one piece is left');
  assert.equal(cutDoor(LONG, 0, [4, 3], [4.1, 3]), null);
  assert.equal(cutDoor(cut.walls, cut.at, [4.6, 3], [5.5, 3]), null, 'a door in a door');
});

test('a wall made a door and back, a door kept by the GM, one taken off', () => {
  const door = asDoor(LONG, 0, true);
  assert.ok(door[0].door);
  assert.deepEqual(keptDoor(door, 0, true)[0], { ...door[0], gm: true });
  assert.deepEqual(keptDoor(keptDoor(door, 0, true), 0, false), door);
  assert.deepEqual(asDoor(keptDoor(door, 0, true), 0, false), LONG);
  const secret = secretDoor(door, 0, true);
  assert.deepEqual(secret[0], { ...door[0], gm: true, secret: true }, 'only the GM opens a secret one');
  assert.deepEqual(secretDoor(secret, 0, false), keptDoor(door, 0, true));
  assert.deepEqual(keptDoor(secret, 0, false), door, 'a door everybody opens is no secret');
  assert.deepEqual(dropWall(LONG, 0), []);
});

test('a wall drawn with several clicks is whole for a door; a corner and a door end it', () => {
  const run: MapWall[] = [{ a: [0, 3], b: [3, 3] }, { a: [6, 3], b: [3, 3] }, { a: [6, 3], b: [6, 6] }, { a: [6, 3], b: [9, 3], door: 'door-1' }, { a: [0, 3], b: [0, 0] }];
  const one = wholeWall(run, 1);
  assert.deepEqual(one.walls[one.at], { a: [6, 3], b: [0, 3] });
  assert.equal(one.walls.length, 4);
  assert.deepEqual(wholeWall(run, 2).walls.length, 5, 'nothing in line with it');
  assert.equal(cutDoor(one.walls, one.at, [2.5, 3], [3.5, 3])?.walls.length, 6);
  // a wall going back over itself is not in line with it
  assert.equal(wholeWall([{ a: [0, 3], b: [3, 3] }, { a: [3, 3], b: [1, 3] }], 0).walls.length, 2);
});

test('a room is four walls; one beside it shares a wall and keeps its door', () => {
  const one = addRoom([], [6, 6], [0, 3])!;
  assert.deepEqual(one, [{ a: [0, 3], b: [6, 3] }, { a: [6, 3], b: [6, 6] }, { a: [6, 6], b: [0, 6] }, { a: [0, 6], b: [0, 3] }]);
  const door = cutDoor(one, 1, [6, 4], [6, 5])!.walls;
  const two = addRoom(door, [6, 0], [12, 6])!;
  // only the piece of the shared side above the first room is new
  assert.deepEqual(two.slice(door.length), [{ a: [6, 0], b: [12, 0] }, { a: [12, 0], b: [12, 6] }, { a: [12, 6], b: [6, 6] }, { a: [6, 3], b: [6, 0] }]);
  assert.equal(addRoom([], [0, 0], [5, 0.1]), null);
  assert.deepEqual(addRoom(one, [0, 3], [6, 6]), one, 'the same room again adds nothing');
  const full = Array.from({ length: MAP_WALLS - 3 }, (_, i): MapWall => ({ a: [i * 0.04, 0], b: [i * 0.04, 1] }));
  assert.equal(addRoom(full, [0, 5], [5, 9]), null);
});

test('a low wall stays low around a door and in line with low ones alone', () => {
  const low = asLow(LONG, 0, true);
  assert.deepEqual(low, [{ ...LONG[0], low: true }]);
  assert.deepEqual(asLow(low, 0, false), LONG);
  const cut = cutDoor(low, 0, [4, 3], [5, 3])!;
  assert.deepEqual(cut.walls.map((w) => w.low ?? false), [true, true, false]);
  assert.equal('low' in asDoor(low, 0, true)[0], false);
  const line: MapWall[] = [{ a: [0, 3], b: [3, 3], low: true }, { a: [3, 3], b: [6, 3] }];
  assert.deepEqual(wholeWall(line, 0).walls[wholeWall(line, 0).at], line[0]);
});

test('the entry goes to the middle of its cell, inside the map', () => {
  assert.deepEqual(cellMiddle([2, 2], grid, 30, 15), [2.25, 2.25]);
  assert.deepEqual(cellMiddle([30, 15], grid, 30, 15), [29.25, 14.25]);
});
