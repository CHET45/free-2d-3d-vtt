// Turning the triangles of the tagged meshes into the closed, outward-wound solids the sight core needs: weld,
// degenerate faces, flipped winding, open surfaces thickened, disjoint pieces of one mesh apart.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../model.ts';
import { createSight } from './sight.ts';
import { buildSolids, buildSolidsSteps, solidCheck, THICKNESS, trianglesOf } from './solids.ts';
import type { SightMesh } from './solids.ts';

/** The twelve triangles of an axis-aligned box, outward wound, non-indexed (as three's merged batches hold them). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  // quads wound counter-clockwise seen from outside
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) out.push(...v[a], ...v[b], ...v[c], ...v[a], ...v[c], ...v[d]);
  return out;
}

/** The same triangles with every face turned over (b and c swapped). */
function flipped(tris: number[]): number[] {
  const out = [...tris];
  for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) [out[i + 3 + k], out[i + 6 + k]] = [out[i + 6 + k], out[i + 3 + k]];
  return out;
}

const solidsOf = (m: SightMesh) => Array.from({ length: m.solids.length - 1 }, (_, i) => solidCheck(m, i));

test('a box stays one closed solid of twelve triangles and eight welded vertices, outward wound', () => {
  const { mesh, report } = buildSolids([box(0, 0, 0, 2, 3, 0.25)]);
  assert.equal(mesh.indices.length / 3, 12);
  assert.equal(mesh.vertices.length / 3, 8);
  assert.deepEqual([...mesh.solids], [0, 12]);
  const [s] = solidsOf(mesh);
  assert.equal(s.closed, true);
  assert.ok(Math.abs(s.volume - 1.5) < 1e-6, `volume ${s.volume}`);
  assert.deepEqual(report, { parts: 1, closed: 1, flipped: 0, thickened: 0, dropped: 0 });
});

test('an inside-out box (a mirrored matrix) is turned outward', () => {
  const { mesh, report } = buildSolids([flipped(box(0, 0, 0, 1, 1, 1))]);
  const [s] = solidsOf(mesh);
  assert.equal(s.closed, true);
  assert.ok(s.volume > 0.999);
  assert.equal(report.flipped, 1);
});

test('vertices land on the millimetre grid; a face that collapses there is dropped and the solid stays closed', () => {
  const tris = box(0.0001, 0, 0, 1.0004, 1, 1);
  // a sliver whose corners weld into one vertex
  tris.push(0.5, 0.5, 0.5, 0.5002, 0.5, 0.5, 0.5, 0.5003, 0.5);
  const { mesh } = buildSolids([tris]);
  for (const v of mesh.vertices) assert.ok(Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-3, `${v}`);
  assert.equal(mesh.indices.length / 3, 12);
  assert.equal(solidsOf(mesh)[0].closed, true);
});

test('an open plane facing up becomes a closed slab under it, THICKNESS deep, its top where it was drawn', () => {
  const plane = [0, 0, 0, 4, 0, -4, 0, 0, -4, 0, 0, 0, 4, 0, 0, 4, 0, -4];
  const { mesh, report } = buildSolids([plane]);
  assert.equal(report.thickened, 1);
  const checks = solidsOf(mesh);
  assert.equal(checks.length, 2, 'one prism per triangle');
  for (const s of checks) assert.equal(s.closed, true);
  const total = checks.reduce((n, s) => n + s.volume, 0);
  assert.ok(Math.abs(total - 16 * THICKNESS) < 1e-6, `volume ${total}`);
  let top = -Infinity, bottom = Infinity;
  for (let i = 1; i < mesh.vertices.length; i += 3) {
    top = Math.max(top, mesh.vertices[i]);
    bottom = Math.min(bottom, mesh.vertices[i]);
  }
  assert.equal(top, 0);
  assert.ok(Math.abs(bottom + THICKNESS) < 1e-6);
});

test('two disjoint boxes in one mesh are two solids; one of them flipped is turned alone', () => {
  const { mesh, report } = buildSolids([[...box(0, 0, 0, 1, 1, 1), ...flipped(box(3, 0, 0, 4, 2, 1))]]);
  const checks = solidsOf(mesh);
  assert.equal(checks.length, 2);
  for (const s of checks) {
    assert.equal(s.closed, true);
    assert.ok(s.volume > 0.999);
  }
  assert.equal(report.flipped, 1);
});

test('a flat closed shell (a box of zero height) is thickened, not kept as two faces back to back', () => {
  const { mesh, report } = buildSolids([box(0, 1, 0, 1, 1, 1)]);
  assert.equal(report.thickened, 1);
  for (const s of solidsOf(mesh)) {
    assert.equal(s.closed, true);
    assert.ok(s.volume > 0);
  }
});

test('trianglesOf gives nine floats per triangle in solid order; an empty input gives an empty mesh', () => {
  const { mesh } = buildSolids([box(0, 0, 0, 1, 1, 1)]);
  const t = trianglesOf(mesh);
  assert.equal(t.length, 12 * 9);
  const empty = buildSolids([]).mesh;
  assert.equal(empty.indices.length, 0);
  assert.deepEqual([...empty.solids], [0]);
});

test('vertices shared by two touching boxes are welded once; each box stays its own closed solid', () => {
  const { mesh } = buildSolids([box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1)]);
  assert.equal(mesh.vertices.length / 3, 12);
  assert.deepEqual(solidsOf(mesh).map((s) => s.closed), [true, true]);
});

test('blocks of one mesh that touch stay as they are, as though each were a part of its own', () => {
  const wall = Array.from({ length: 12 }, (_, i) => box(i % 4, Math.floor(i / 4), 0, i % 4 + 1, Math.floor(i / 4) + 1, 0.25));
  for (const [name, blocks] of Object.entries({
    'a wall of blocks': wall,
    'side by side along an edge alone': [box(0, 0, 0, 1, 1, 1), box(1, 1, 0, 2, 2, 1)],
    'round a corner': [box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1), box(1, 0, 1, 2, 1, 2)],
  })) {
    const one = buildSolids([blocks.flat()]);
    assert.deepEqual(one.report, { parts: 1, closed: 1, flipped: 0, thickened: 0, dropped: 0 }, name);
    assert.deepEqual(trianglesOf(one.mesh), trianglesOf(buildSolids(blocks).mesh), name);
    assert.ok(Math.abs(solidsOf(one.mesh)[0].volume - solidsOf(buildSolids(blocks).mesh).reduce((v, s) => v + s.volume, 0)) < 1e-6, name);
    // the whole mesh inside out is turned
    assert.deepEqual(buildSolids([flipped(blocks.flat())]).report, { parts: 1, closed: 1, flipped: 1, thickened: 0, dropped: 0 }, name);
  }
});

test('blocks that lie one in another stay as they are too: a beam sunk into its posts, a block in the corner of a larger one', () => {
  for (const [name, blocks] of Object.entries({
    'a gate': [box(0, 0, 0, 1, 3, 1), box(3, 0, 0, 4, 3, 1), box(0, 2, 0, 4, 3, 1)],
    'in a corner': [box(0, 0, 0, 1, 1, 1), box(0, 0, 0, 0.5, 1, 0.5)],
  })) {
    const one = buildSolids([blocks.flat()]);
    assert.deepEqual(one.report, { parts: 1, closed: 1, flipped: 0, thickened: 0, dropped: 0 }, name);
    assert.deepEqual(trianglesOf(one.mesh), trianglesOf(buildSolids(blocks).mesh), name);
    assert.deepEqual(buildSolids([flipped(blocks.flat())]).report, { parts: 1, closed: 1, flipped: 1, thickened: 0, dropped: 0 }, name);
  }
});

test('blocks that touch, one of them inside out, are made of their faces', () => {
  const block = box(0, 0, 0, 1, 1, 1);
  // the third has a face of its own on a face of the first and of the second, and either could be the one it ends
  const nook = [...box(0, 0, 0.5, 2, 1, 1), ...box(0, 0.5, 0.5, 1, 1, 1)];
  assert.equal(buildSolids([[...nook, ...flipped(box(0, 0, 0, 1, 1, 0.5))]]).report.thickened, 1);
  for (const other of [flipped(box(1, 0, 0, 2, 1, 1)), flipped(box(1, 1, 0, 2, 2, 1))]) {
    const { mesh, report } = buildSolids([[...block, ...other]]);
    assert.equal(report.thickened, 1);
    assert.ok(solidsOf(mesh).every((s) => s.closed && s.volume > 0));
  }
});

test('a slab inside out, sunk into the walls it lies on, is made of its faces: the room under it is no solid rock', () => {
  const walls = [box(0, 0, 0, 6, 3, 0.3), box(0, 0, 5.7, 6, 3, 6), box(0, 0, 0.3, 0.3, 3, 5.7), box(5.7, 0, 0.3, 6, 3, 5.7)].flat();
  const posts = [box(0, 0, 0, 1, 3, 1), box(3, 0, 0, 4, 3, 1)].flat();
  for (const [name, part, feet, eye] of [
    ['a room', [...walls, ...flipped(box(0, 2.7, 0, 6, 3, 6))], [3, 0, 3], [3, 1.6, 3]],
    ['a gate', [...posts, ...flipped(box(0, 2, 0, 4, 3, 1))], [2, 0, 0.5], [2, 1.6, 3]],
  ] as Array<[string, number[], Vec3, Vec3]>) {
    for (const [way, given] of [['as drawn', part], ['all of it turned', flipped(part)]] as const) {
      const { mesh, report } = buildSolids([given]);
      assert.deepEqual([report.closed, report.thickened], [0, 1], `${name}, ${way}`);
      if (way !== 'as drawn') continue;
      const sight = createSight(trianglesOf(mesh));
      assert.equal(sight.stand(feet).blind, false, name);
      const { surface, normal, count } = sight.cells;
      const under = Array.from({ length: count }, (_, i) => i).filter((i) => normal[i * 3 + 1] < -0.9 && surface[i * 3 + 1] > 1.9);
      const seen = new Set(sight.visibleCells(eye));
      assert.ok(under.some((i) => seen.has(i)), `${name}: the underside is seen`);
    }
  }
});

test('in steps: a level of a big open floor and thousands of boxes gives the same mesh, in many short steps', () => {
  // one part: a floor of 2 × 120 × 120 triangles in one piece, then 3000 boxes; a second part: the boxes turned over
  const floor: number[] = [];
  for (let i = 0; i < 120; i++) {
    for (let j = 0; j < 120; j++) {
      const [x0, z0, x1, z1] = [i * 0.5, j * 0.5, i * 0.5 + 0.5, j * 0.5 + 0.5];
      floor.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x0, 0, z0, x1, 0, z1, x1, 0, z0);
    }
  }
  const boxes: number[] = [];
  for (let i = 0; i < 3000; i++) boxes.push(...box(i % 60, 1, Math.floor(i / 60), (i % 60) + 0.3, 1.5, Math.floor(i / 60) + 0.3));
  const parts = [[...floor, ...boxes], flipped(boxes)];
  const whole = buildSolids(parts);
  const steps = buildSolidsSteps(parts);
  let n = 0;
  let r = steps.next();
  while (!r.done) {
    n++;
    r = steps.next();
  }
  assert.deepEqual(r.value, whole);
  // 2 × 120 × 120 + 2 × 36 000 triangles, a step every few thousand of them
  assert.ok(n >= 40, `${n} steps`);
  assert.equal(whole.report.thickened, 1);
  assert.equal(whole.report.closed, 6000);
});
