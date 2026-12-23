// The smallest pieces leave an oversize sight geometry; the walls and the closed solids stay.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitSolids, SMALL_CM } from './fit.ts';
import { buildSolids, solidCheck } from './solids.ts';

/** A closed box, outward wound, nine numbers per triangle. */
function box(x: number, y: number, z: number, w: number, h: number, d: number): number[] {
  const p = (i: number) => [x + (i & 1 ? w : 0), y + (i & 2 ? h : 0), z + (i & 4 ? d : 0)];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3]];
  return quads.flatMap(([a, b, c, e]) => [a, b, c, a, c, e]).flatMap(p);
}
const wall = box(0, 0, 0, 4, 3, 0.2);
const bolts = Array.from({ length: 10 }, (_, i) => box(i, 0, 1, 0.05, 0.05, 0.05));
const bottles = Array.from({ length: 10 }, (_, i) => box(i, 0, 2, 0.1, 0.25, 0.1));
const big = 1e9;

test('a mesh within the budget stays the very same', () => {
  const { mesh, sizes } = buildSolids([wall, ...bolts]);
  const r = fitSolids(mesh, sizes);
  assert.equal(r.mesh, mesh);
  assert.deepEqual(r.fit, { under: 0, solids: 0, tris: 0 });
});

test('the smallest go first, and only as many sizes as it takes; what stays is closed and keeps its place', () => {
  const { mesh, sizes } = buildSolids([...bolts, wall, ...bottles]);
  const r = fitSolids(mesh, sizes, { tris: 12 * 11, bytes: big });
  assert.deepEqual(r.fit, { under: 6, solids: 10, tris: 120 });
  assert.equal(r.mesh.solids.length - 1, 11);
  assert.equal(r.mesh.vertices.length / 3, 11 * 8, 'no vertex of a dropped piece is left');
  for (let i = 0; i < 11; i++) assert.ok(solidCheck(r.mesh, i).closed);
  assert.deepEqual([...r.mesh.vertices.subarray(0, 3)], [0, 0, 0]);
  const all = fitSolids(mesh, sizes, { tris: 12, bytes: big });
  assert.deepEqual([all.fit.solids, all.mesh.solids.length - 1], [20, 1], 'the wall alone');
});

test('the bytes count too', () => {
  const { mesh, sizes } = buildSolids([wall, ...bolts]);
  const r = fitSolids(mesh, sizes, { tris: big, bytes: 12 * 8 + 12 * 12 + 8 });
  assert.equal(r.fit.solids, 10);
});

test('large pieces are never dropped, whatever the budget; a floor cut into small triangles counts as one piece', () => {
  const floor: number[] = [];
  for (let x = 0; x < 10; x++) for (let z = 0; z < 10; z++) {
    const [a, b, c, d] = [x / 10, (x + 1) / 10, z / 10, (z + 1) / 10];
    floor.push(a, 0, c, a, 0, d, b, 0, d, a, 0, c, b, 0, d, b, 0, c);
  }
  const { mesh, sizes } = buildSolids([floor, wall, ...bolts]);
  assert.equal(mesh.solids.length - 1, 211);
  const r = fitSolids(mesh, sizes, { tris: 1, bytes: 1 });
  assert.equal(r.fit.under, SMALL_CM);
  assert.equal(r.mesh.solids.length - 1, 201, 'every triangle of the floor and the wall');
});
