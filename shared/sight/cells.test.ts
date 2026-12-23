import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../model.ts';
import { mulberry32 } from '../rng.ts';
import { buildOccluders } from './boxes.ts';
import { buildCells, cellAt, cellKey, cellsAt, faceOf, unpackKey, voxelOf } from './cells.ts';
import type { CellTable } from './cells.ts';
import { indexTriangles, segmentBlocker } from './tris.ts';
import type { TriangleIndex } from './tris.ts';
import { sceneKit } from './testkit.ts';
import type { SceneKit } from './testkit.ts';

interface Built { t: CellTable; index: TriangleIndex; at: (p: Vec3, n?: Vec3) => number }

function cellsOf(make: (k: SceneKit) => void, opts: Parameters<typeof buildCells>[1] = {}): Built {
  const kit = sceneKit();
  make(kit);
  const index = indexTriangles(kit.triangles());
  const t = buildCells(index, opts);
  return { t, index, at: (p, n = [0, 1, 0]) => cellAt(t, index, p, n) };
}

function cellsWithFace(t: CellTable, face: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < t.count; i++) if (unpackKey(t.keys[i]).face === face) out.push(i);
  return out;
}

const pt = (t: CellTable, i: number, which: 'surface' | 'point' = 'surface'): Vec3 =>
  [t[which][i * 3], t[which][i * 3 + 1], t[which][i * 3 + 2]];

test('keys pack voxel, face and part and unpack again, negative coordinates included', () => {
  // The grid is shifted by a quarter voxel: planes at −0.125, 0.375, … for 0.5 m
  assert.equal(voxelOf(0, 0.5), 0);
  assert.equal(voxelOf(-1e-7, 0.5), 0);
  assert.equal(voxelOf(0.375, 0.5), 1);
  assert.equal(voxelOf(-0.126, 0.5), -1);
  const k = cellKey(-3.2, 0.1, 7.9, 0.5, 2, 3);
  assert.deepEqual(unpackKey(k), { ix: -7, iy: 0, iz: 16, face: 2, part: 3 });
  assert.ok(Number.isSafeInteger(cellKey(8000, 4000, -8000, 0.5, 5, 15)));
  assert.equal(faceOf(0, 1, 0), 2);
  assert.equal(faceOf(0, -1, 0), 3);
  assert.equal(faceOf(-0.9, 0.1, 0.2), 1);
  assert.equal(faceOf(0.1, 0.2, 0.9), 4);
  // A 45° slope counts as a floor
  assert.equal(faceOf(Math.SQRT1_2, Math.SQRT1_2, 0), 2);
});

test('a floor slab gives one cell per voxel on top, nudged up off the surface', () => {
  const { t } = cellsOf((k) => k.box([0, -0.2, 0], [4, 0, 4]));
  const top = cellsWithFace(t, 2);
  // 4 m spans nine shifted voxels per axis; a corner voxel 12.5 cm square may catch no sample
  assert.ok(top.length >= 77 && top.length <= 81, `top cells ${top.length}`);
  for (const i of top) {
    const s = pt(t, i), p = pt(t, i, 'point');
    assert.equal(s[1], 0);
    assert.ok(Math.abs(p[1] - t.nudge) < 1e-9);
    const { ix, iz } = unpackKey(t.keys[i]);
    assert.equal(voxelOf(s[0], 0.5), ix);
    assert.equal(voxelOf(s[2], 0.5), iz);
    assert.deepEqual([...t.normal.subarray(i * 3, i * 3 + 3)], [0, 1, 0]);
  }
  // The keys are sorted and unique: an id is the index
  for (let i = 1; i < t.count; i++) assert.ok(t.keys[i] > t.keys[i - 1]);
});

test('cellAt finds the cell of a surface point', () => {
  const { t, at } = cellsOf((k) => k.box([0, -0.2, 0], [4, 0, 4]));
  const i = at([1.1, 0, 2.7]);
  assert.ok(i >= 0);
  assert.deepEqual(unpackKey(t.keys[i]), { ix: 2, iy: 0, iz: 5, face: 2, part: 0 });
  assert.equal(at([10, 0, 10]), -1);
});

test('the floor under a wall gets no cells and a cell half under it centres on the open half', () => {
  const { t, at } = cellsOf((k) => {
    k.box([0, -0.2, 0], [4, 0, 4]);
    // A wall standing on the floor over x 1.6..2.6 (the voxel 1.375–1.875 is half covered, 1.875–2.375 fully)
    k.box([1.6, 0, 0], [2.6, 3, 4]);
  });
  for (const i of cellsWithFace(t, 2)) {
    const s = pt(t, i);
    if (s[1] !== 0) continue;
    assert.ok(s[0] < 1.6 || s[0] > 2.6, `floor cell centre ${s} is under the wall`);
  }
  const half = at([1.5, 0, 1.2]);
  assert.ok(half >= 0 && pt(t, half)[0] < 1.6);
  assert.equal(cellsAt(t, [2.1, 0, 1.2], [0, 1, 0]).length, 0, 'no cell in a voxel under the wall');
  // The wall's top and both sides have cells
  assert.ok(at([2.1, 3, 1]) >= 0);
  assert.ok(at([1.6, 1, 1], [-1, 0, 0]) >= 0);
  assert.ok(at([2.6, 1, 1], [1, 0, 0]) >= 0);
});

test('a wall inside one voxel splits its floor into a cell on each side', () => {
  const { t, at } = cellsOf((k) => {
    // A floor of 0.25 m quads, so that both strips beside the wall catch samples
    k.box([0, -0.2, 0], [4, 0, 4], 0.25);
    // Voxel 4 spans x 1.875..2.375; the wall stands inside it
    k.box([2.0, 0, 0], [2.2, 3, 4]);
  });
  for (const z of [1.2, 1.7, 2.6, 3.1]) {
    const parts = cellsAt(t, [2.1, 0, z], [0, 1, 0]);
    assert.equal(parts.length, 2, `parts at z ${z}`);
    const a = at([1.93, 0, z]), b = at([2.3, 0, z]);
    assert.ok(a >= 0 && b >= 0 && a !== b);
    assert.ok(pt(t, a)[0] < 2.0 && pt(t, b)[0] > 2.2);
  }
});

test('a turned wall splits the voxels it crosses; a closing door splits them too when given', () => {
  const { t, index } = cellsOf((k) => {
    k.box([0, -0.2, 0], [6, 0, 6]);
    k.obb([3, 1.5, 3], [0.1, 1.5, 5], 37);
  });
  const r = (37 * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const side = (p: Vec3): number => c * (p[0] - 3) - s * (p[2] - 3);
  // Every floor point near the wall maps to a cell whose centre is on its own side
  for (let x = 0.05; x < 6; x += 0.1) {
    for (let z = 0.05; z < 6; z += 0.1) {
      const d = side([x, 0, z]);
      if (Math.abs(d) < 0.15 || Math.abs(d) > 0.6) continue;
      const id = cellAt(t, index, [x, 0, z], [0, 1, 0]);
      if (id < 0) continue;
      assert.ok(Math.sign(side(pt(t, id))) === Math.sign(d), `point ${x},${z} maps to a cell across the wall`);
    }
  }

  // A doorway with no static door: the threshold voxel is one cell, unless the closed door is a splitter
  const door = (k: SceneKit): void => {
    k.box([0, -0.2, -3], [4, 0, 3]);
    k.box([1.9, 0, -3], [2.1, 3, -0.5]);
    k.box([1.9, 0, 0.5], [2.1, 3, 3]);
  };
  const open = cellsOf(door);
  assert.equal(cellsAt(open.t, [2.0, 0, 0.1], [0, 1, 0]).length, 1);
  const split = cellsOf(door, { splitters: buildOccluders([{ id: 'door', center: [2, 1, 0], half: [0.05, 1, 0.5] }]) });
  assert.equal(cellsAt(split.t, [2.0, 0, 0.1], [0, 1, 0]).length, 2);
});

test('a thin wall has separate cells on its two sides in the same voxel', () => {
  const { t, at } = cellsOf((k) => k.box([1.0, 0, 0], [1.1, 2, 2]));
  const a = at([1.0, 0.7, 0.7], [-1, 0, 0]);
  const b = at([1.1, 0.7, 0.7], [1, 0, 0]);
  assert.ok(a >= 0 && b >= 0 && a !== b);
  assert.ok(pt(t, a, 'point')[0] < 1.0 && pt(t, b, 'point')[0] > 1.1);
});

test('a face lying on another solid is buried; a cover thinner than the nudge pulls the test point in', () => {
  const { t } = cellsOf((k) => {
    k.box([0, -0.2, 0], [4, 0, 4]);
    // A wall on a 5 cm slab: the wall's bottom face lies on the slab's top
    k.box([0, 1.5, 0], [4, 1.55, 4]);
    k.box([0, 1.55, 1.8], [4, 4, 2]);
    // A 2 cm mat floating 1 cm over the floor: the floor under it must not test from above the mat
    k.box([3, 0.01, 3], [3.9, 0.03, 3.9]);
  });
  for (const i of cellsWithFace(t, 3)) assert.ok(Math.abs(pt(t, i)[1] - 1.55) > 1e-6, 'wall bottom on the slab');
  for (const i of cellsWithFace(t, 2)) {
    const s = pt(t, i), p = pt(t, i, 'point');
    if (s[1] === 0 && s[0] > 3.05 && s[0] < 3.85 && s[2] > 3.05 && s[2] < 3.85) assert.ok(p[1] < 0.01, `test point ${p} above the mat`);
  }
});

test('a slope gets cells with its own normal; steps get centres on real treads', () => {
  const { t } = cellsOf((k) => k.ramp({ x0: 0, x1: 4, z0: 0, z1: 2, y0: 0, y1: 2, base: 0, along: 'x' }));
  const slope = cellsWithFace(t, 2).filter((i) => t.normal[i * 3] < -0.1);
  assert.ok(slope.length >= 16);
  for (const i of slope) {
    const s = pt(t, i);
    assert.ok(Math.abs(s[1] - s[0] / 2) < 1e-6, 'centre lies on the slope');
  }

  const st = cellsOf((k) => {
    for (let s = 0; s < 10; s++) k.box([s * 0.28, 0, 0], [(s + 1) * 0.28, (s + 1) * 0.18, 1]);
  }).t;
  for (const i of cellsWithFace(st, 2)) {
    const s = pt(st, i);
    const step = Math.min(9, Math.floor(s[0] / 0.28));
    assert.ok(Math.abs(s[1] - (step + 1) * 0.18) < 1e-6, `tread centre ${s}`);
  }
});

test('small and sliver triangles still get cells', () => {
  const { t, at } = cellsOf((k) => {
    k.box([5, 5, 5], [5.05, 5.05, 5.05]);
    // A sliver 6 m long and 1 cm wide, facing up
    k.plane([[0, 0, 0], [6, 0, 0], [6, 0, 0.01]], [0, 1, 0]);
  });
  assert.ok(at([5.02, 5.05, 5.02]) >= 0);
  const sliver = cellsWithFace(t, 2).filter((i) => pt(t, i)[1] === 0);
  assert.ok(sliver.length >= 11, `sliver cells ${sliver.length}`);
});

test('ids do not depend on the order of the triangles', () => {
  const kit = sceneKit();
  kit.box([0, -0.2, 0], [6, 0, 5], 1);
  kit.box([2.05, 0, 1], [2.3, 3, 4]);
  kit.obb([4, 1, 2.5], [0.1, 1, 2], 25);
  kit.ramp({ x0: 3, x1: 5, z0: 0, z1: 1, y0: 0, y1: 1, base: 0, along: 'x' });
  const tris = kit.triangles();
  const shuffled = new Float32Array(tris.length);
  const n = tris.length / 9;
  const order = [...Array(n).keys()];
  const rnd = mulberry32(3);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  order.forEach((src, dst) => shuffled.set(tris.subarray(src * 9, src * 9 + 9), dst * 9));
  const a = buildCells(indexTriangles(tris)), b = buildCells(indexTriangles(shuffled));
  assert.equal(a.count, b.count);
  assert.deepEqual([...a.keys], [...b.keys]);
  for (let i = 0; i < a.count * 3; i++) assert.ok(Math.abs(a.surface[i] - b.surface[i]) < 1e-6);
});

const extraOf = (t: CellTable, i: number, k: number): Vec3 => [t.extra[i * 6 + k * 3], t.extra[i * 6 + k * 3 + 1], t.extra[i * 6 + k * 3 + 2]];

test('second samples: up to two more test points per cell, in its voxel, apart from the centre and reaching it', () => {
  const { t, index } = cellsOf((k) => {
    k.box([0, -0.2, 0], [4, 0, 4]);
    // a wall inside voxels, so parts are split and their extras stay on their own side
    k.box([2.0, 0, 0], [2.2, 3, 4]);
  });
  assert.equal(t.extra.length, t.count * 6);
  assert.equal(t.extraCount.length, t.count);
  let two = 0, none = 0;
  for (let i = 0; i < t.count; i++) {
    const n = t.extraCount[i];
    assert.ok(n <= 2);
    if (n === 2) two++;
    if (n === 0) none++;
    const c = pt(t, i, 'point');
    const { ix, iy, iz } = unpackKey(t.keys[i]);
    for (let k = 0; k < n; k++) {
      const e = extraOf(t, i, k);
      assert.ok(Math.hypot(e[0] - c[0], e[1] - c[1], e[2] - c[2]) > 0.05, `extra ${k} of ${i} apart from the centre`);
      // the extra's surface point lies in the cell's voxel (its test point is nudged off by the nudge at most)
      const nrm: Vec3 = [t.normal[i * 3], t.normal[i * 3 + 1], t.normal[i * 3 + 2]];
      const s: Vec3 = [e[0] - nrm[0] * t.nudge, e[1] - nrm[1] * t.nudge, e[2] - nrm[2] * t.nudge];
      assert.deepEqual([voxelOf(s[0], 0.5), voxelOf(s[1], 0.5), voxelOf(s[2], 0.5)], [ix, iy, iz]);
      assert.equal(segmentBlocker(index, c[0], c[1], c[2], e[0], e[1], e[2], -1), -1, 'an extra reaches the centre past the geometry');
    }
    if (n === 2) {
      const a = extraOf(t, i, 0), b = extraOf(t, i, 1);
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.05, 'the two extras apart');
    }
  }
  assert.ok(two > t.count / 2, `cells with two extras ${two} of ${t.count}`);
  // a corner voxel of the slab 12.5 cm square holds one sample: no extra, judged by its centre
  assert.ok(none > 0);
});

test('cell → part: the first part box holding the centre; none → part 0', () => {
  const parts = [{ min: [0, -1, 0], max: [2, 1, 3] }, { min: [1, -1, 0], max: [4, 1, 3] }] as Array<{ min: Vec3; max: Vec3 }>;
  const { t } = cellsOf((k) => k.box([0, -0.2, 0], [4, 0, 4]), { parts });
  assert.equal(t.cellPart.length, t.count);
  const top = cellsWithFace(t, 2);
  for (const i of top) {
    const [x, , z] = pt(t, i);
    const want = z > 3 ? 0 : x <= 2 ? 1 : 2;
    assert.equal(t.cellPart[i], want, `cell at ${x}, ${z}`);
  }
  assert.ok(top.some((i) => t.cellPart[i] === 0) && top.some((i) => t.cellPart[i] === 2));
  // without parts every cell is part 0, «always drawn»
  const bare = cellsOf((k) => k.box([0, -0.2, 0], [4, 0, 4])).t;
  assert.ok(bare.cellPart.every((p) => p === 0));
});
