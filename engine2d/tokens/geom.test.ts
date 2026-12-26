import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellsOf, discRadius, facingOf, moveLabel, pickAt, platePlace, snapPoint } from './geom.ts';

const grid = { step: 1.5, offset: [0, 0] as [number, number] };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('a person covers one cell, a large figurine a square of round(scale) cells', () => {
  assert.equal(cellsOf(undefined), 1);
  assert.equal(cellsOf(1), 1);
  assert.equal(cellsOf(1.4), 1);
  assert.equal(cellsOf(1.5), 2);
  assert.equal(cellsOf(2.2), 2);
  assert.equal(cellsOf(3), 3);
  assert.equal(cellsOf(40), 6);
  near(discRadius(1, 1.5), 0.645);
});

test('one cell lands in the middle of a cell, two by two on a crossing, inside the map: by the edge in the last cell', () => {
  assert.deepEqual(snapPoint(1.0, 2.0, grid, 1, 30, 45), [0.75, 2.25]);
  assert.deepEqual(snapPoint(2.0, 2.0, grid, 2, 30, 45), [1.5, 1.5]);
  // by the edge: the middle of the last cell, never the edge itself
  assert.deepEqual(snapPoint(-3, 50, grid, 1, 30, 45), [0.75, 44.25]);
  assert.deepEqual(snapPoint(31, -1, grid, 2, 30, 45), [28.5, 1.5]);
  const off = { step: 1.5, offset: [0.5, 0.25] as [number, number] };
  const [x, z] = snapPoint(1.0, 1.0, off, 1, 30, 45);
  near(x, 1.25);
  near(z, 1.0);
});

test('the plate of a chosen figurine goes under its disc when the bar of the round lies where it would stand', () => {
  const bar = { left: 442, right: 582, bottom: 100 };
  assert.deepEqual(platePlace(512, 155, 38, bar), { y: 203, under: true });
  assert.deepEqual(platePlace(512, 300, 38, bar), { y: 258, under: false }, 'clear of it');
  assert.deepEqual(platePlace(200, 155, 38, bar), { y: 113, under: false }, 'beside it');
  assert.deepEqual(platePlace(512, 155, 38, null), { y: 113, under: false });
  assert.deepEqual(platePlace(512, 50, 38, bar), { y: 8, under: false }, 'the disc itself is under the bar: nothing to save');
});

test('the pick takes the figurine drawn last among those touched', () => {
  const list = [{ id: 'a', x: 1, z: 1, r: 0.6 }, { id: 'b', x: 1.5, z: 1, r: 0.6 }];
  assert.equal(pickAt(list, 1.2, 1)?.id, 'b');
  assert.equal(pickAt(list, 0.5, 1)?.id, 'a');
  assert.equal(pickAt(list, 5, 5), null);
  assert.equal(pickAt(list, 2.3, 1, 0.3)?.id, 'b');
  assert.equal(pickAt(list, 0.45, 1, 1)?.id, 'a', 'one touched outright before one within the slack, though it is drawn over');
  assert.equal(pickAt([{ id: 'far', x: 5, z: 1, r: 0.5 }, { id: 'near', x: 3, z: 1, r: 0.5 }, { id: 'farther', x: 6, z: 1, r: 0.5 }], 3.8, 1, 2)?.id, 'near', 'the nearest rim');
});

test('the move read-out in metres, feet and cells; the facing of a step', () => {
  assert.equal(moveLabel(4.5, 0, 1.5), '4,5 м (15 фт) · 3 кл.');
  assert.equal(moveLabel(3, 3, 1.5), '4,2 м (14 фт) · 2,8 кл.');
  assert.deepEqual((['straight', 'one', 'alternate'] as const).map((rule) => moveLabel(9, -9, 1.5, rule)),
    ['12,7 м (42 фт) · 8,5 кл.', '9 м (30 фт) · 6 кл.', '13,5 м (45 фт) · 9 кл.']);
  // beside «осталось 0 м» at a speed of 35 feet, and beside «сверх скорости на 1 фт» at 5
  assert.equal(moveLabel(10.653, 0, 1.5, 'straight', { m: 10.653, mark: [35, true] }), '10,5 м (35 фт) · 7,1 кл.');
  assert.equal(moveLabel(1.53, 0, 1.5, 'straight', { m: 1.53, mark: [5, false] }), '1,8 м (6 фт) · 1 кл.');
  near(facingOf(0, 1, 7), 0);
  near(facingOf(1, 0, 7), Math.PI / 2);
  assert.equal(facingOf(0, 0, 7), 7);
});
