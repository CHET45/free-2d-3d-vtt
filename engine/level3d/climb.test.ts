// What the hole before a figurine leaves whole: the floor and all one comes up to from it, and no wall.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drain } from '../core/steps.ts';
import type { Block } from '../../shared/level-testkit.ts';
import { climbSteps, keeps, under } from './climb.ts';
import type { Triangles } from './raster.ts';

/** The tops and bottoms of the boxes; `tops`: of their tops alone, as a model of single sheets has it. */
const boxes = (blocks: readonly Block[], tops = false): Triangles => (each) => {
  for (const [[x0, y0, z0], [x1, y1, z1]] of blocks) {
    each(x0, y1, z0, x0, y1, z1, x1, y1, z1);
    each(x0, y1, z0, x1, y1, z1, x1, y1, z0);
    if (tops) continue;
    each(x0, y0, z0, x1, y0, z1, x0, y0, z1);
    each(x0, y0, z0, x1, y0, z0, x1, y0, z1);
  }
};
const CUT = 3;
const FLOOR: Block = [[0, -0.2, 0], [12, 0, 8]];
/** Twelve steps up along x from 2 to 5, a metre wide; `foot`: where the underside of a step at such a height is. */
const flight = (foot: (top: number) => number): Block[] =>
  Array.from({ length: 12 }, (_, i) => [[2 + i * 0.25, foot(0.2 * (i + 1)), 4], [2.25 + i * 0.25, 0.2 * (i + 1), 5]]);
/** The same of twelve plates one on another, each shorter than the one under it. */
const STACK: Block[] = Array.from({ length: 12 }, (_, i) => [[2 + i * 0.25, 0.2 * i, 4], [5, 0.2 * (i + 1), 5]]);
const kept = (blocks: readonly Block[], tops = false): ((x: number, y: number, z: number) => boolean) => {
  const climb = drain(climbSteps(boxes([FLOOR, ...blocks], tops), { x: 0, z: 0, w: 12, d: 8 }, CUT));
  assert.ok(climb);
  return (x, y, z) => keeps(climb, { x, y, z });
};

test('a flight of stairs is kept, with its sides down to the floor as far up as nobody hides behind them, whatever it is made of', () => {
  for (const [name, is] of Object.entries({
    solid: kept(flight(() => 0)), stacked: kept(STACK), sheets: kept(flight(() => 0), true),
  })) {
    for (const [i, x] of [2.12, 3.12, 4.12, 4.87].entries()) {
      const top = 0.2 * ([0, 4, 8, 11][i] + 1);
      assert.ok(is(x, top, 4.5), `${name}: the step at ${x}`);
      for (const z of [4, 5]) assert.ok(is(x, top - 0.1, z) && is(x, 0.1, z) === (top < 1.9), `${name}: its side at ${x}, ${z}`);
      assert.ok(!is(x, top + 0.4, 4.5), `${name}: nothing over it`);
    }
    assert.ok(is(5, 2.3, 4.5), `${name}: its back`);
    assert.ok(!is(3.12, 0.8, 3.7) && !is(3.12, 0.8, 5.3) && !is(5.3, 1, 4.5), `${name}: what stands beside it`);
  }
});

test('no gap is left in the side of a flight whose steps do not fall on the places of the grid', () => {
  const is = kept(Array.from({ length: 12 }, (_, i) => [[2 + i * 0.225, 0, 4], [2.225 + i * 0.225, 0.2 * (i + 1), 5.2]]));
  for (let i = 0; i < 12; i++) {
    for (const x of [0.001, 0.05, 0.1, 0.15, 0.224]) {
      for (const z of [3.999, 4, 5.2, 5.201]) assert.ok(is(2 + i * 0.225 + x, 0.2 * (i + 1) - 0.01, z), `step ${i}, ${x} from its edge, at ${z}`);
    }
  }
});

test('under the upper steps of an open flight, where one walks, a wall is a wall', () => {
  const is = kept(flight((top) => top - 0.05));
  assert.ok(is(4.87, 2.38, 4.5) && is(4.87, 2.1, 4.5));
  assert.ok(!is(4.87, 1.5, 4.5));
  assert.ok(is(3.12, 0.5, 4.5), 'where nobody has room it is one with the steps');
});

test('a ramp and what they lead to are kept, a gallery without the walls under it', () => {
  const ramp: Triangles = (each) => {
    boxes([FLOOR, [[6, 2, 4], [10, 2.2, 7]]])(each);
    each(1, 0, 4, 1, 0, 5, 6, 2.2, 5);
    each(1, 0, 4, 6, 2.2, 5, 6, 2.2, 4);
  };
  const climb = drain(climbSteps(ramp, { x: 0, z: 0, w: 12, d: 8 }, CUT));
  assert.ok(climb);
  const is = (x: number, y: number, z: number): boolean => keeps(climb, { x, y, z });
  assert.ok(is(3.5, 1.1, 4.5) && is(3.5, 0.6, 4));
  assert.ok(is(8, 2.2, 5) && is(8, 2, 4));
  assert.ok(!is(8, 1, 4) && !is(8, 1, 5.5));
});

test('no wall is kept: thin or thick, whole or ruined, nor a cupboard nobody gets on', () => {
  const ruin: Block[] = Array.from({ length: 12 }, (_, i) => [[2 + i * 0.25, 0, 1], [2.25 + i * 0.25, 0.2 * (i + 1), 1.3]]);
  const is = kept([...flight(() => 0), ...ruin, [[7, 0, 0], [7.2, 3, 8]], [[8, 0, 0], [12, 3, 2]], [[8, 0, 5], [10, 2, 5.8]], [[5, 0, 4], [5.3, 2.5, 8]]]);
  assert.ok(is(3.12, 0.8, 4), 'the flight beside them is');
  assert.ok(!is(4.1, 1.2, 1.15), 'a ruined wall');
  assert.ok(!is(7.1, 1.5, 3) && !is(10, 1.5, 1), 'walls up to the cut');
  assert.ok(!is(9, 1.5, 5.4), 'a cupboard');
  assert.ok(!is(5.15, 1.5, 7), 'a wall the flight ends at');
});

test('a low dais is walked on though no steps lead to it', () => {
  const is = kept([[[6, 0, 2], [10, 0.9, 6]]]);
  assert.ok(is(8, 0.9, 4) && is(8, 0.5, 2));
});

test('a wall under the edge of a terrace the stairs lead to is a wall: who stands in the room behind it is seen', () => {
  const room: Block[] = [[[5, 0, 2], [9, 2.2, 2.2]], [[5, 0, 5.8], [9, 2.2, 6]], [[8.8, 0, 2], [9, 2.2, 6]], [[5, 2.2, 2], [9, 2.4, 6]]];
  const is = kept([...flight(() => 0), ...room]);
  assert.ok(is(7, 2.3, 4) && is(7, 2.3, 5.9), 'the terrace');
  assert.ok(!is(7, 1.2, 5.9) && !is(8.9, 1.2, 4), 'its walls');
});

test('who stands at the side of a flight is beside it, not under it; who stands under a low landing is under it to its edge', () => {
  const climb = drain(climbSteps(boxes([FLOOR, ...flight(() => 0), [[5, 0.9, 1], [9, 1, 3]]]), { x: 0, z: 0, w: 12, d: 8 }, CUT));
  assert.ok(climb);
  for (const x of [3.62, 4.12]) {
    for (const z of [3.95, 5.05]) {
      assert.ok(keeps(climb, { x, y: 0.9, z }), 'the side is kept');
      assert.ok(!under(climb, { x, y: 0.9, z }), `beside the step at ${x}, ${z}`);
    }
    assert.ok(under(climb, { x, y: 0.9, z: 4.5 }));
  }
  for (const [x, z] of [[7, 2], [7, 1.05], [7, 2.95], [5.05, 2]]) assert.ok(under(climb, { x, y: 0.8, z }), `under the landing at ${x}, ${z}`);
});

test('what slants more than a ramp is a roof, a tent or a rock', () => {
  const lean = (degrees: number): boolean => {
    const x = 5 + 2.5 / Math.tan(degrees * Math.PI / 180);
    const climb = drain(climbSteps((each) => {
      boxes([FLOOR])(each);
      each(5, 0, 1, 5, 0, 7, x, 2.5, 7);
      each(5, 0, 1, x, 2.5, 7, x, 2.5, 1);
    }, { x: 0, z: 0, w: 12, d: 8 }, CUT));
    return keeps(climb!, { x: (5 + x) / 2, y: 1.2, z: 4 });
  };
  assert.deepEqual([20, 35, 40, 50, 60].map(lean), [true, true, true, false, false]);
});

test('steps with gaps between them are one flight, and so is each of two flights one under the other', () => {
  const open: Block[] = Array.from({ length: 12 }, (_, i) => [[2 + i * 0.3, 0.2 * (i + 1) - 0.05, 4], [2.24 + i * 0.3, 0.2 * (i + 1), 5]]);
  const gaps = kept(open);
  for (let i = 0; i < 12; i++) assert.ok(gaps(2.12 + i * 0.3, 0.2 * (i + 1) - 0.02, 4.5), `step ${i}`);
  // up to a landing and back over itself
  const back: Block[] = Array.from({ length: 12 }, (_, i) => [[4.75 - i * 0.25, 2.4 + 0.2 * (i + 1) - 0.05, 4], [5 - i * 0.25, 2.4 + 0.2 * (i + 1), 5]]);
  const climb = drain(climbSteps(boxes([FLOOR, ...flight((top) => top - 0.05), [[5, 2.2, 3], [7, 2.4, 6]], ...back]), { x: 0, z: 0, w: 12, d: 8 }, 6));
  assert.ok(climb);
  for (let i = 0; i < 11; i++) {
    const x = 2.12 + i * 0.25;
    assert.ok(keeps(climb, { x, y: 0.2 * (i + 1) - 0.02, z: 4.5 }), `the lower at ${x}`);
    assert.ok(keeps(climb, { x, y: 2.4 + 0.2 * (12 - i) - 0.02, z: 4.5 }), `the upper at ${x}`);
  }
});
