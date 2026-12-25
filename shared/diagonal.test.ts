// One rule for a diagonal: six cells along it count the same as a way, in cells and as the edge of the ring of speed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addWay, cellsText, DIAGONALS, NO_WAY, reachAlong, wayMetres, wayOf, wayOver, withRise } from './diagonal.ts';
import type { Diagonal, Measure } from './diagonal.ts';

const STEP = 1.5;
const by = (rule: Diagonal): Measure => ({ rule, step: STEP });
const cells = (rule: Diagonal, ...legs: Array<[number, number]>): number =>
  Math.round((wayMetres(legs.reduce((w, [x, z]) => addWay(w, wayOf(x * STEP, z * STEP)), NO_WAY), by(rule)) / STEP) * 100) / 100;

test('six cells along a diagonal by each rule; along a line all agree', () => {
  assert.deepEqual(DIAGONALS.map((r) => cells(r, [6, 6])), [8.49, 6, 9]);
  assert.deepEqual(DIAGONALS.map((r) => cells(r, [-6, 0])), [6, 6, 6]);
  assert.deepEqual([1, 2, 3, 4].map((n) => cells('alternate', [n, -n])), [1, 3, 4, 6], '5, 15, 20, 30 feet');
  assert.equal(cells('alternate', [5, 2]), 6);
});

test('the count of diagonal steps goes on over the legs of a way', () => {
  assert.equal(cells('alternate', [1, 1], [1, -1]), 3);
  assert.equal(cells('one', [1, 1], [1, -1]), 2);
  assert.deepEqual(wayOver([[0, 0], [3, 3], [6, 3]]), addWay(wayOf(3, 3), wayOf(3, 0)));
});

test('a difference of height is one more diagonal by the same rule; none changes nothing', () => {
  const up = (rule: Diagonal, flat: number, rise: number): number => Math.round((withRise(flat * STEP, rise * STEP, by(rule)) / STEP) * 100) / 100;
  assert.deepEqual(DIAGONALS.map((r) => up(r, 6, 6)), [8.49, 6, 9], 'six cells away and six up count as six along a diagonal');
  assert.deepEqual(DIAGONALS.map((r) => up(r, 0, 6)), [6, 6, 6], 'straight up');
  assert.deepEqual(DIAGONALS.map((r) => up(r, 4, -2)), [4.47, 4, 5], 'down as up');
  assert.deepEqual(DIAGONALS.map((r) => up(r, 5, 0)), [5, 5, 5]);
  assert.equal(withRise(3, 4, { rule: 'alternate', step: 0 }), 5, 'without cells the line through the air');
});

test('without cells every rule is the straight line', () => {
  for (const rule of DIAGONALS) assert.equal(wayMetres(wayOf(3, 4), { rule, step: 0 }), 5);
  assert.deepEqual([cellsText(9, 1.5), cellsText(12.728, 1.5)], ['6', '8,5']);
});

test('the edge of the ring parts the cells one gets to from the others, whatever was gone before', () => {
  for (const rule of DIAGONALS) {
    for (const before of [[0, 0], [1, 1], [2, 1], [2, 2], [1, 0]] as Array<[number, number]>) {
      const spent = wayOf(before[0] * STEP, before[1] * STEP);
      // 30 feet, a little over six cells
      const left = 9.144 - wayMetres(spent, by(rule));
      for (let x = -7; x <= 7; x++) {
        for (let z = -7; z <= 7; z++) {
          if (x === 0 && z === 0) continue;
          const d = Math.hypot(x, z);
          const may = wayMetres(addWay(spent, wayOf(x * STEP, z * STEP)), by(rule)) <= 9.144;
          assert.equal(d * STEP <= reachAlong(left, spent, by(rule), x / d, z / d) + 1e-9, may, `${rule} after ${before}: ${x}, ${z}`);
        }
      }
    }
  }
});
