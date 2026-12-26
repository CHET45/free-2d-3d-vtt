// The roof and the entrance of a level found by rays dropped through it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block, Point } from '../../shared/level-testkit.ts';
import { planOf } from './plan.ts';
import type { Triangles } from './plan.ts';

/** The tops and bottoms of the boxes; their sides are on edge and mean nothing here. */
const boxes = (...blocks: Block[]): Triangles => (each) => {
  for (const [[x0, y0, z0], [x1, y1, z1]] of blocks) {
    each(x0, y1, z0, x0, y1, z1, x1, y1, z1);
    each(x0, y1, z0, x1, y1, z1, x1, y1, z0);
    each(x0, y0, z0, x1, y0, z1, x0, y0, z1);
    each(x0, y0, z0, x1, y0, z0, x1, y0, z1);
  }
};
const FLOOR: Block = [[0, 0, 0], [12, 0.2, 8]];
const ROOF: Block = [[0, 3.2, 0], [12, 3.4, 8]];
const wall = (from: Point, to: Point): Block => [from, to];
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test('a slab over the rooms is the roof, and the lintels under it are not', () => {
  const lintels = [2, 5, 8].map((x) => wall([x, 2.3, 3], [x + 1, 3.2, 3.2]));
  const plan = planOf(boxes(FLOOR, ROOF, ...lintels), 12, 8);
  near(plan.roof ?? NaN, 3.2);
  assert.ok(plan.entry);
  near(plan.entry[1], 0.2);
  assert.ok(Math.hypot(plan.entry[0] - 6, plan.entry[2] - 4) < 1, `the middle: ${plan.entry}`);
});

test('a roof of one sheet that faces the sky is a roof as well', () => {
  const sheet: Triangles = (each) => {
    boxes(FLOOR)(each);
    each(0, 3, 0, 0, 3, 8, 12, 3, 8);
    each(0, 3, 0, 12, 3, 8, 12, 3, 0);
  };
  near(planOf(sheet, 12, 8).roof ?? NaN, 3);
});

test('a level open to the sky has none, though it has walls and an arch', () => {
  const walls = [wall([0, 0.2, 0], [12, 3, 0.3]), wall([0, 0.2, 7.7], [12, 3, 8]), wall([5.5, 0.2, 0], [6.6, 3, 8])];
  const plan = planOf(boxes(FLOOR, ...walls), 12, 8);
  assert.equal(plan.roof, null);
  assert.ok(plan.entry);
  near(plan.entry[1], 0.2);
  assert.ok(plan.entry[0] < 5.5 || plan.entry[0] > 6.6, 'the entrance is not in the wall of the middle');
  assert.equal(planOf(boxes(FLOOR, wall([5, 2.4, 3], [6, 3, 4])), 12, 8).roof, null, 'one arch is no roof');
});

test('the entrance is on the floor that most of the level is on, never on a table or under a low shelf', () => {
  const table = wall([4, 0.2, 2], [8, 1.1, 6]);
  const plan = planOf(boxes(FLOOR, table), 12, 8);
  assert.ok(plan.entry);
  near(plan.entry[1], 0.2);
  assert.ok(plan.entry[0] < 4 || plan.entry[0] > 8 || plan.entry[2] < 2 || plan.entry[2] > 6);
  const low = planOf(boxes(FLOOR, wall([0, 1.5, 0], [10, 1.7, 8])), 12, 8);
  assert.ok(low.entry && (low.entry[0] > 10 || low.entry[1] > 1), `${low.entry}`);
});

test('nobody enters on the roof, in a wall or in a doorway narrower than two steps', () => {
  // the rooms full of things: the top of the roof is by far the largest open floor
  const things = [wall([0, 0.2, 0], [12, 1, 2]), wall([0, 0.2, 6], [12, 1, 8])];
  for (const cut of [undefined, 3]) {
    const { entry } = planOf(boxes(FLOOR, ROOF, ...things), 12, 8, cut);
    assert.ok(entry);
    near(entry[1], 0.2);
    assert.ok(entry[2] > 2 && entry[2] < 6, `${entry}`);
  }
  // the wall of the middle touches the floor and the roof, or goes into both, whatever the order of the parts
  for (const [low, high] of [[0.2, 3.2], [0.1, 3.3]]) {
    const middle = [wall([5.5, low, 0], [6.6, high, 3.5]), wall([5.5, low, 4.5], [6.6, high, 8]), wall([5.5, 2.3, 3.5], [6.6, high, 4.5])];
    for (const parts of [[FLOOR, ROOF, ...middle], [...middle, ROOF, FLOOR]]) {
      const { entry } = planOf(boxes(...parts), 12, 8);
      assert.ok(entry && (entry[0] < 5.5 || entry[0] > 6.6), `${low}: ${entry}`);
      near(entry[1], 0.2);
    }
  }
  // two storeys of one size: the lower one
  const { entry } = planOf(boxes(FLOOR, wall([0, 3.2, 0], [12, 3.4, 8]), wall([0, 6.4, 0], [12, 6.6, 8])), 12, 8);
  near(entry?.[1] ?? NaN, 0.2);
});

test('nothing under the rays: no roof and no entrance', () => {
  assert.deepEqual(planOf(() => {}, 12, 8), { roof: null, entry: null });
  assert.deepEqual(planOf((each) => each(0, 0, 0, 0, 5, 0, 5, 5, 0), 12, 8), { roof: null, entry: null });
  assert.deepEqual(planOf((each) => each(NaN, 0, 0, 0, 5, NaN, 5, 5, 0), 12, 8), { roof: null, entry: null });
});

test('a file of huge triangles laid over each other ends the search, not the page', () => {
  const start = performance.now();
  const plan = planOf((each) => { for (let i = 0; i < 100_000; i++) each(0, i, 0, 0, i, 1000, 1000, i, 1000); }, 1000, 1000);
  assert.deepEqual(plan, { roof: null, entry: null });
  assert.ok(performance.now() - start < 20_000);
});
