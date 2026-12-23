import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../model.ts';
import { mulberry32 } from '../rng.ts';
import { boxBlocker, buildOccluders } from './boxes.ts';
import type { SightBox } from './boxes.ts';
import { boxPoints, eyePoint, tokenPoints } from './points.ts';
import { indexTriangles, segmentBlocker } from './tris.ts';
import { sceneKit } from './testkit.ts';

const seg = (set: ReturnType<typeof buildOccluders>, a: Vec3, b: Vec3, ignore?: string): boolean =>
  boxBlocker(set, a[0], a[1], a[2], b[0], b[1], b[2], ignore) >= 0;

test('an axis-aligned box blocks the segments through it and not those beside it', () => {
  const set = buildOccluders([{ id: 'door', center: [0, 1, 0], half: [0.5, 1, 0.05] }]);
  assert.equal(seg(set, [0, 1, -3], [0, 1, 3]), true);
  assert.equal(seg(set, [0.6, 1, -3], [0.6, 1, 3]), false);
  assert.equal(seg(set, [0, 2.1, -3], [0, 2.1, 3]), false);
  // A segment that stops short of the box
  assert.equal(seg(set, [0, 1, -3], [0, 1, -0.1]), false);
});

test('yaw turns the box like three.js rotation.y in degrees', () => {
  // A thin door 2 m wide along x, turned 90°: it now runs along z
  const set = buildOccluders([{ id: 'door', center: [0, 1, 0], half: [1, 1, 0.05], yaw: 90 }]);
  assert.equal(seg(set, [-3, 1, 0.8], [3, 1, 0.8]), true);
  assert.equal(seg(set, [0.8, 1, -3], [0.8, 1, 3]), false);
});

test('a yawed box agrees with the same box as triangles', () => {
  const rnd = mulberry32(5);
  const yaw = 37;
  const half: Vec3 = [1.2, 0.8, 0.3];
  const center: Vec3 = [2, 1, -1];
  const set = buildOccluders([{ id: 'b', center, half, yaw }]);
  // The same box as a triangle solid, its corners turned by hand
  const r = (yaw * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const corner = (x: number, y: number, z: number): Vec3 => [center[0] + c * x + s * z, center[1] + y, center[2] - s * x + c * z];
  const kit = sceneKit();
  const pts = (sx: number[], sy: number[], sz: number[]): Vec3[] => sx.map((_, i) => corner(sx[i] * half[0], sy[i] * half[1], sz[i] * half[2]));
  for (const ax of [0, 1, 2]) {
    for (const sign of [-1, 1]) {
      const quad: number[][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const xs: number[] = [], ys: number[] = [], zs: number[] = [];
      for (const [p, q] of quad) {
        const v = ax === 0 ? [sign, p, q] : ax === 1 ? [p, sign, q] : [p, q, sign];
        xs.push(v[0]); ys.push(v[1]); zs.push(v[2]);
      }
      kit.face(pts(xs, ys, zs), center);
    }
  }
  const index = indexTriangles(kit.triangles());
  let hits = 0;
  for (let i = 0; i < 2000; i++) {
    const a: Vec3 = [rnd() * 8 - 2, rnd() * 3 - 0.5, rnd() * 8 - 5];
    const b: Vec3 = [rnd() * 8 - 2, rnd() * 3 - 0.5, rnd() * 8 - 5];
    // Segments ending inside the box are blocked by the box but not by its surface: skip them
    const local = (p: Vec3): boolean => {
      const dx = p[0] - center[0], dz = p[2] - center[2];
      return Math.abs(c * dx - s * dz) < half[0] && Math.abs(p[1] - center[1]) < half[1] && Math.abs(s * dx + c * dz) < half[2];
    };
    if (local(a) || local(b)) continue;
    const want = segmentBlocker(index, a[0], a[1], a[2], b[0], b[1], b[2], -1) >= 0;
    assert.equal(seg(set, a, b), want, `segment ${i}`);
    if (want) hits++;
  }
  assert.ok(hits > 100);
});

test('the ignored box lets segments through; other boxes still block', () => {
  const boxes: SightBox[] = [
    { id: 'door-a', center: [0, 1, 0], half: [0.5, 1, 0.05] },
    { id: 'door-b', center: [0, 1, 2], half: [0.5, 1, 0.05] },
  ];
  const set = buildOccluders(boxes);
  assert.equal(seg(set, [0, 1, -1], [0, 1, 1], 'door-a'), false);
  assert.equal(seg(set, [0, 1, -1], [0, 1, 3], 'door-a'), true);
  assert.equal(seg(set, [0, 1, -1], [0, 1, 3], 'door-b'), true);
});

test('many boxes: the tree finds the one in the way', () => {
  const boxes: SightBox[] = [];
  for (let i = 0; i < 100; i++) boxes.push({ id: `b${i}`, center: [i * 3, 1, 0], half: [0.5, 1, 0.5], yaw: i * 7 });
  const set = buildOccluders(boxes);
  assert.equal(seg(set, [60, 1, -3], [60, 1, 3]), true);
  assert.equal(seg(set, [61.5, 1, -3], [61.5, 1, 3]), false);
  assert.equal(seg(set, [-5, 1, 0], [400, 1, 0]), true);
  assert.equal(seg(set, [-5, 3, 0], [400, 3, 0]), false);
  assert.equal(buildOccluders([]).count, 0);
  assert.equal(seg(buildOccluders([]), [0, 0, 0], [1, 1, 1]), false);
});

test('the eye stands eye height above the feet along up', () => {
  assert.deepEqual(eyePoint([1, 2, 3]), [1, 3.6, 3]);
  assert.deepEqual(eyePoint([1, 2, 3], { height: 1 }), [1, 3, 3]);
  // On a wall: up is +x
  assert.deepEqual(eyePoint([0, 2, 0], { up: [2, 0, 0], height: 1.5 }), [1.5, 2, 0]);
});

test('a token is seen at its feet, chest and head', () => {
  const pts = tokenPoints([0, 0, 0]);
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[0][1] - 0.2) < 1e-9);
  assert.ok(pts[1][1] > 1 && pts[1][1] < 1.4);
  assert.ok(pts[2][1] > 1.6 && pts[2][1] < 1.8);
  const upside = tokenPoints([0, 5, 0], { up: [0, -1, 0], height: 2 });
  assert.ok(Math.abs(upside[2][1] - (5 - 0.95 * 2)) < 1e-9);
});

test('an object is seen at its centre and its corners pulled in', () => {
  const pts = boxPoints({ id: 'crate', center: [0, 0.5, 0], half: [0.5, 0.5, 0.5] });
  assert.equal(pts.length, 9);
  assert.deepEqual(pts[0], [0, 0.5, 0]);
  for (const p of pts.slice(1)) {
    assert.ok(p[1] > 0 && p[1] < 1, 'corners stay off the floor it stands on');
    assert.ok(Math.abs(Math.abs(p[0]) - 0.48) < 1e-9);
  }
  const turned = boxPoints({ id: 'crate', center: [0, 0.5, 0], half: [1, 0.5, 0.1], yaw: 90 });
  assert.ok(turned.slice(1).every((p) => Math.abs(p[0]) < 0.1 && Math.abs(p[2]) > 0.9));
});
