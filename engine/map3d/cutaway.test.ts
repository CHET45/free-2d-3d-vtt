import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bar } from '../../shared/walls.ts';
import { hides, inRoom, inTheWay, pieces, screenOf, type Look } from './cutaway.ts';

const bar = (ax: number, az: number, bx: number, bz: number): Bar => ({ a: [ax, az], b: [bx, bz] });
/** Two rooms side by side along x, 5 × 5 m each, the outer walls in one piece; a doorway of 1 m in the wall between. */
const HOUSE = [bar(0, 0, 10, 0), bar(0, 5, 10, 5), bar(0, 0, 0, 5), bar(10, 0, 10, 5), bar(5, 0, 5, 2), bar(5, 3, 5, 5)];
const HIGH = 2.7;

test('a wall is cut where another meets it, inside its own ends alone, and loses no length', () => {
  const cut = pieces(HOUSE);
  assert.equal(cut.length, 8);
  const length = (list: readonly Bar[]): number => list.reduce((s, { a, b }) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
  assert.ok(Math.abs(length(cut) - length(HOUSE)) < 1e-9);
  for (const { a, b } of cut) for (const [x, z] of [a, b]) assert.ok(x >= 0 && x <= 10 && z >= 0 && z <= 5, `${x}, ${z}`);
  // a wall whose line would cross another far past its end stays whole
  assert.deepEqual(pieces([bar(0, 0, 4, 0)], [bar(9, -3, 9, 3), bar(2, 3, 2, 9)]), [bar(0, 0, 4, 0)]);
  // no splinters: a crossing near an end cuts nothing off
  assert.equal(pieces([bar(0, 0, 4, 0)], [bar(0.2, -1, 0.2, 1)]).length, 1);
});

test('a room is a spot with walls nearly all round; a gap leaves it one, an open yard is none', () => {
  assert.equal(inRoom(2, 2, HOUSE), true);
  assert.equal(inRoom(4.5, 2.5, HOUSE), true, 'by the doorway');
  assert.equal(inRoom(5, 6, HOUSE), false);
  assert.equal(inRoom(-0.6, 2, HOUSE), false);
  assert.equal(inRoom(1, 1, [bar(0, 0, 0, 5), bar(0, 0, 5, 0)]), false, 'a corner is not a room');
});

/** The keys of the pieces of the house that are down for a look. */
function downFor(look: Partial<Look>): string[] {
  const l: Look = { eye: [5, 12, 12], target: [5, 0, 2.5], feet: [], ...look };
  return pieces(HOUSE).filter((p) => inTheWay(screenOf(p, HIGH, HOUSE), l)).map(({ a, b }) => `${a.join()}-${b.join()}`);
}

test('from above the walls before the rooms go down, the outer ones at the back and at the sides stay', () => {
  assert.deepEqual(downFor({}).filter((k) => /,5-\d+,5$/.test(k)), ['0,5-5,5', '5,5-10,5'], 'the front');
  assert.deepEqual(downFor({}).filter((k) => /,0-\d+,0$/.test(k)), [], 'the back');
  assert.ok(!downFor({}).includes('0,0-0,5') && !downFor({}).includes('10,0-10,5'), 'the sides seen from inside');
  // from the other side it is the other way round
  assert.deepEqual(downFor({ eye: [5, 12, -7] }).filter((k) => /,0-\d+,0$/.test(k)), ['0,0-5,0', '5,0-10,0']);
});

test('from low down inside a room the walls stay; from outside only the one before what is looked at goes down', () => {
  assert.deepEqual(downFor({ eye: [1, 1.7, 1], target: [4, 1, 3.5] }), []);
  assert.deepEqual(downFor({ eye: [2, 2, 9], target: [2, 0, 2.5] }), ['0,5-5,5']);
});

test('a wall that hides a figurine from above goes down though there is no room behind it', () => {
  const back = '0,0-5,0';
  assert.ok(!downFor({}).includes(back));
  assert.ok(downFor({ feet: [[2, 0, -0.8]] }).includes(back));
  assert.ok(!downFor({ feet: [[2, 0, -6]] }).includes(back), 'seen over the wall');
});

test('a wall hides what the line of sight passes below its top', () => {
  const s = screenOf(bar(0, 0, 4, 0), HIGH, []);
  assert.equal(hides(s, [2, 2, 4], [2, 0, -4]), true);
  assert.equal(hides(s, [2, 30, 4], [2, 0, -4]), false);
  assert.equal(hides(s, [2, 2, 4], [2, 0, 1]), false, 'before the wall');
  assert.equal(hides(s, [9, 2, 4], [9, 0, -4]), false, 'past its end');
});
