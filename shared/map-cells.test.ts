import test from 'node:test';
import assert from 'node:assert/strict';
import { freeSpot } from './map-cells.ts';

const GRID = { step: 1.5, offset: [0, 0] as [number, number] };
const off = (taken: Array<[number, number]>) => (x: number, z: number): boolean => taken.every(([a, b]) => Math.hypot(a - x, b - z) > 0.1);

test('a free spot: the cell itself, else the nearest free one, and the cell itself when nothing round it is free', () => {
  assert.deepEqual(freeSpot(3.1, 3.2, GRID, 1, 24, 18, off([])), [3.75, 3.75]);
  const next = freeSpot(3.1, 3.2, GRID, 1, 24, 18, off([[3.75, 3.75]]));
  assert.equal(Math.hypot(next[0] - 3.75, next[1] - 3.75), 1.5);
  assert.deepEqual(freeSpot(3.1, 3.2, GRID, 1, 24, 18, () => false), [3.75, 3.75]);
});

test('a free spot stays on the map', () => {
  const [x, z] = freeSpot(0, 0, GRID, 1, 3, 1.5, off([[0.75, 0.75]]));
  assert.deepEqual([x, z], [2.25, 0.75]);
});
