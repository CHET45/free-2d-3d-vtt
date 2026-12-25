import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawnOf, edgeAlong, overFloor, rimOf, solidAt, wallAlong, wholeOf } from './outline.ts';

/** A picture of `#` (there) and `.` (clear), a metre a cell. */
const picture = (...rows: string[]) => {
  const px = new Uint8ClampedArray(rows.join('').split('').flatMap((c) => [0, 0, 0, c === '#' ? 255 : 0]));
  return drawnOf(px, rows[0].length, rows.length, rows[0].length, rows.length);
};

test('the floor is where the picture is drawn, and nowhere past the map', () => {
  const d = picture('.##', '.##');
  assert.deepEqual([solidAt(d, 0.5, 0.5), solidAt(d, 1.5, 0.5), solidAt(d, 3, 2), solidAt(d, 3.1, 1), solidAt(d, -0.1, 1)], [false, true, true, false, false]);
  assert.ok(solidAt(wholeOf(24, 16), 0, 16));
});

test('how far the floor goes on from a spot', () => {
  const d = picture('####', '##..');
  assert.ok(Math.abs(edgeAlong(d, 0.5, 1.5, 1, 0, 9) - 1.5) < 0.11);
  assert.ok(Math.abs(edgeAlong(d, 0.5, 0.5, 1, 0, 9) - 3.5) < 0.11, 'the edge of the map');
  assert.equal(edgeAlong(d, 0.5, 0.5, 1, 0, 2), Infinity);
});

test('the edge goes round the drawn part in whole sides, out of it', () => {
  const key = (s: { a: number[]; b: number[]; n: number[] }) => [...s.a, ...s.b, ...s.n].map((v) => v + 0).join(' ');
  assert.deepEqual(new Set(rimOf(picture('....', '.##.', '....'))!.map(key)), new Set([
    '1 1 3 1 0 -1', '1 2 3 2 0 1', '1 1 1 2 -1 0', '3 1 3 2 1 0',
  ]));
  assert.equal(rimOf(wholeOf(24, 16))!.length, 4);
  // a stairwell has sides of its own, which look into it
  assert.equal(rimOf(picture('###', '#.#', '###'))!.length, 8);
});

test('two cells that touch by a corner keep their sides apart', () => {
  assert.equal(rimOf(picture('#.', '.#'))!.length, 8);
});

test('dots all over the picture make no sides', () => {
  const row = (r: number) => Array.from({ length: 80 }, (_, c) => ((c + r) % 2 === 0 ? '#' : '.')).join('');
  assert.equal(rimOf(picture(...Array.from({ length: 80 }, (_, r) => row(r)))), null);
});

test('a line of the grid is drawn over the floor alone', () => {
  assert.deepEqual(overFloor(picture('.#.#'), [0, 0.5], [4, 0.5], 1), [[[1, 0.5], [2, 0.5]], [[3, 0.5], [4, 0.5]]]);
  assert.deepEqual(overFloor(wholeOf(3, 3), [0, 0], [0, 3], 1), [[[0, 0], [0, 3]]]);
});

test('a way over a raised map ends at the first line it meets, not at one behind or beside it', () => {
  const lines: Array<{ a: [number, number]; b: [number, number] }> = [{ a: [4, 0], b: [4, 2] }, { a: [6, 0], b: [6, 8] }];
  assert.ok(Math.abs(wallAlong(lines, 1, 1, 1, 0, 9) - 3) < 1e-9);
  assert.ok(Math.abs(wallAlong(lines, 1, 5, 1, 0, 9) - 5) < 1e-9, 'past the end of the near one');
  assert.equal(wallAlong(lines, 1, 1, -1, 0, 9), Infinity);
  assert.equal(wallAlong(lines, 1, 1, 0, 1, 9), Infinity, 'along both');
  assert.equal(wallAlong(lines, 1, 1, 1, 0, 2), Infinity, 'farther than asked');
});
