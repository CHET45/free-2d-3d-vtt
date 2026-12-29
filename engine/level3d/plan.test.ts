// The roof, the storeys and the entrance of a level found by rays dropped through it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block, Point } from '../../shared/level-testkit.ts';
import { planOf } from './plan.ts';
import type { Triangles } from './raster.ts';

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
    const { entry } = planOf(boxes(FLOOR, ROOF, ...things), 12, 8, { cut });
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
  assert.deepEqual(planOf(() => {}, 12, 8), { roof: null, entry: null, storeys: [] });
  assert.deepEqual(planOf((each) => each(0, 0, 0, 0, 5, 0, 5, 5, 0), 12, 8), { roof: null, entry: null, storeys: [] });
  assert.deepEqual(planOf((each) => each(NaN, 0, 0, 0, 5, NaN, 5, 5, 0), 12, 8), { roof: null, entry: null, storeys: [] });
});

test('a file of huge triangles laid over each other ends the search, not the page', () => {
  const start = performance.now();
  const plan = planOf((each) => { for (let i = 0; i < 100_000; i++) each(0, i, 0, 0, i, 1000, 1000, i, 1000); }, 1000, 1000);
  assert.deepEqual(plan, { roof: null, entry: null, storeys: [] });
  assert.ok(performance.now() - start < 20_000);
});

test('the storeys are told by their floors, each from the underside of its slab; tables, landings and a level of one floor are none', () => {
  const two = [FLOOR, wall([0, 3, 0], [12, 3.2, 8]), wall([0, 6.2, 0], [12, 6.4, 8])];
  const table = wall([1, 0.2, 1], [6, 1.1, 5]);
  const beam = wall([0, 2.6, 4], [12, 3, 4.6]);
  const { storeys } = planOf(boxes(...two, table, beam), 12, 8);
  assert.deepEqual(storeys.map((s) => [s.y, s.under].map((x) => Math.round(x * 100) / 100)), [[0.2, 0], [3.2, 3]]);
  assert.deepEqual(planOf(boxes(FLOOR, ROOF, table), 12, 8).storeys, []);
  assert.deepEqual(planOf(boxes(...two, wall([0, 4.4, 0], [2, 4.6, 2])), 12, 8).storeys.length, 2, 'a landing');
  // the GM says where they are, a little off the floors themselves
  assert.deepEqual(planOf(boxes(...two), 12, 8, { floors: [0, 3.1] }).storeys.map((s) => [s.y, Math.round(s.under * 100) / 100]), [[0, -0.02], [3.1, 3]]);
});

test('a storey that covers the one below is told from a ledge, a hill, a pit and a gallery', () => {
  const covering = (w: number, d: number, ...blocks: Block[]): number[] => planOf(boxes(...blocks), w, d).storeys.filter((s) => s.covers).map((s) => Math.round(s.y * 10) / 10);
  const roof = wall([0, 9, 0], [12, 9.2, 8]);
  assert.deepEqual(covering(12, 8, FLOOR, wall([0, 3, 0], [12, 3.2, 8]), wall([0, 6, 0], [12, 6.2, 8]), roof), [0.2, 3.2, 6.2], 'a house of three');
  assert.deepEqual(covering(12, 8, wall([0, 0, 0], [4, 0.2, 4]), wall([0, 3, 0], [12, 3.2, 8]), wall([0, 6, 0], [12, 6.2, 8])), [0.2, 3.2], 'a small cellar');
  assert.deepEqual(covering(12, 8, FLOOR, wall([0, 3, 0], [12, 3.2, 2.5]), wall([0, 6, 0], [12, 6.2, 8])), [0.2], 'a hall with a gallery');
  const [yard, house] = [wall([0, 0, 0], [24, 0.2, 24]), [wall([10, 3, 10], [22, 3.2, 18]), wall([10, 6, 10], [22, 6.2, 18])]];
  assert.deepEqual(covering(24, 24, yard, ...house), [0.2, 3.2], 'a house in its yard');
  assert.deepEqual(covering(24, 24, yard, house[0], wall([10, 3.2, 10], [22, 6, 10.2])), [], 'a platform in a yard, open to the sky');
  // solid from the ground up: nobody stands under them
  const ledges = [wall([0, 0, 0], [40, 0.2, 20]), wall([0, 0, 20], [40, 3, 32]), wall([0, 0, 32], [40, 6, 40])];
  assert.deepEqual(covering(40, 40, ...ledges, wall([0, 9, 0], [40, 9.5, 40])), [0.2], 'a cave with ledges');
  assert.deepEqual(covering(40, 40, wall([0, 0, 0], [40, 0.2, 40]), wall([10, 0.2, 10], [30, 4, 30]), wall([10, 6, 10], [11, 7, 11])), [0.2], 'a hill with a flat top');
});

test('the tops of the walls of a level open to the sky are no storey of it: nothing rises over them', () => {
  const ring = (y0: number, y1: number, d: number): Block[] => [
    wall([0, y0, 0], [12, y1, d]), wall([0, y0, 8 - d], [12, y1, 8]), wall([0, y0, 0], [d, y1, 8]), wall([12 - d, y0, 0], [12, y1, 8]), wall([5.8, y0, 0], [6.2, y1, 8]),
  ];
  const wide = (blocks: Block[]): number[] => planOf(boxes(...blocks), 12, 8).storeys.map((s) => Math.round(s.y * 10) / 10);
  assert.deepEqual(wide([FLOOR, ...ring(0.2, 3.2, 0.5)]), [], 'a house without its roof');
  // a large field of low walls, as thin as they are drawn
  const rows = Array.from({ length: 14 }, (_, i) => wall([0, 0.2, 1 + i * 4], [60, 2.8, 1.5 + i * 4]));
  assert.deepEqual(planOf(boxes(wall([0, 0, 0], [60, 0.2, 60]), ...rows), 60, 60).storeys, [], 'a labyrinth');
  // under its roof the upper of two storeys stays
  assert.deepEqual(wide([FLOOR, ...ring(0.2, 3, 0.5), wall([0, 3, 0], [12, 3.2, 8]), ...ring(3.2, 6, 0.5), wall([0, 6, 0], [12, 6.2, 8])]), [0.2, 3.2]);
  // a terrace on the roof with a parapet is added by hand
  assert.deepEqual(wide([FLOOR, ...ring(0.2, 3, 0.5), wall([0, 3, 0], [12, 3.2, 8]), ...ring(3.2, 4.2, 0.5)]), []);
});

test('a floor of one sheet goes with its own storey', () => {
  const sheet: Triangles = (each) => {
    boxes(FLOOR)(each);
    each(0, 3, 0, 0, 3, 8, 12, 3, 8);
    each(0, 3, 0, 12, 3, 8, 12, 3, 0);
  };
  const { storeys } = planOf(sheet, 12, 8, { cut: 9, floors: [0.2, 3] });
  near(storeys[1].under, 2.9);
});
