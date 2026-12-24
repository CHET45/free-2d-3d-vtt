import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellKey, voxelOf } from './cells.ts';
import { cellIds, gridId, gridOf, onceEach } from './grid.ts';

const S = 0.5;
const key = (x: number, y: number, z: number, face: number, part = 0) => cellKey(x, y, z, S, face, part);

test('the box holds every cell, and the numbers follow the keys', () => {
  const keys = Float64Array.from([key(-3, 0, 2, 2), key(4, 0, 2, 2), key(4, 0, 2, 2, 1), key(1, 3, -1, 0), key(1, 3, -1, 5)]).sort();
  const g = gridOf(keys)!;
  assert.deepEqual(g.min, [voxelOf(-3, S), voxelOf(0, S), voxelOf(-1, S)]);
  assert.deepEqual(g.dims, [15, 7, 7]);
  const ids = cellIds(g, keys);
  assert.ok(ids.every((id, i) => i === 0 || id >= ids[i - 1]));
  assert.ok(ids.every((id) => id < 15 * 7 * 7 * 6));
  // two parts of one side are one number
  assert.equal(onceEach(ids).length, 4);
  assert.ok(ids.includes(gridId(g, voxelOf(1, S), voxelOf(3, S), voxelOf(-1, S), 5)));
});

test('no cells and a scene too large have no grid', () => {
  assert.equal(gridOf(new Float64Array(0)), null);
  assert.equal(gridOf(Float64Array.from([key(-8000, 0, -8000, 2), key(8000, 100, 8000, 2)])), null);
});
