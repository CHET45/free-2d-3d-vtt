import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from './model.ts';
import { FLOOR_Y, UP, onFloor, rotateBy, sameUp, storedUp, surfaceFrame, surfaceQuat, unitUp, upOf } from './surface.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const nearVec = (a: Vec3, b: Vec3, eps = 1e-9) => a.forEach((v, i) => near(v, b[i], eps));
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

const NORMALS: Vec3[] = [
  [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
  [0.6, 0.8, 0], [0, 0.6, -0.8], [0.48, -0.6, 0.64], [1e-7, -1, 0], [0, -1, 1e-7],
];

test('a token without up stands on +Y; one with up stands on a copy of it', () => {
  assert.deepEqual(upOf({}), [0, 1, 0]);
  const t = { up: [1, 0, 0] as Vec3 };
  const up = upOf(t);
  assert.deepEqual(up, [1, 0, 0]);
  up[0] = 5;
  assert.deepEqual(t.up, [1, 0, 0]);
  assert.deepEqual(UP, [0, 1, 0]);
});

test('a floor is a normal that looks up more than the ground picker asks; walls and ceilings are not', () => {
  assert.equal(onFloor(undefined), true);
  assert.equal(onFloor([0, 1, 0]), true);
  assert.equal(onFloor([0.6, 0.8, 0]), true);
  assert.equal(onFloor([0, FLOOR_Y, Math.sqrt(1 - FLOOR_Y * FLOOR_Y)]), false);
  assert.equal(onFloor([1, 0, 0]), false);
  assert.equal(onFloor([0, -1, 0]), false);
  assert.equal(onFloor([0.8, -0.6, 0]), false);
});

test('unitUp: a direction of length one, rounded to a ten-thousandth, stable when read again; nothing for zero or junk', () => {
  nearVec(unitUp([0, 3, 0])!, [0, 1, 0]);
  nearVec(unitUp([3, 0, 4])!, [0.6, 0, 0.8]);
  assert.equal(unitUp([0, 0, 0]), null);
  assert.equal(unitUp([1e-9, 0, 0]), null);
  assert.equal(unitUp([Number.NaN, 1, 0]), null);
  assert.equal(unitUp([Infinity, 1, 0]), null);
  for (let i = 0; i < 500; i++) {
    const raw: Vec3 = [Math.sin(i * 1.7) * 3, Math.cos(i * 0.9) * 2, Math.sin(i * 0.31 + 1)];
    const once = unitUp(raw)!;
    near(length(once), 1, 2e-4);
    for (const v of once) assert.equal(Math.round(v * 1e4) / 1e4, v);
    assert.deepEqual(unitUp(once), once, `${raw} → ${once}`);
  }
  assert.ok(!Object.is(unitUp([-0, 1, -0])![0], -0));
});

test('storedUp: +Y is left out, every other surface is kept as a unit vector', () => {
  assert.equal(storedUp(undefined), undefined);
  assert.equal(storedUp([0, 1, 0]), undefined);
  assert.equal(storedUp([0, 2, 0]), undefined);
  assert.equal(storedUp([0.00001, 1, 0]), undefined);
  assert.deepEqual(storedUp([0, 0, -2]), [0, 0, -1]);
  assert.deepEqual(storedUp([0, -1, 0]), [0, -1, 0]);
  assert.equal(storedUp([0, 0, 0]), undefined);
  assert.equal(sameUp(undefined, [0, 1, 0]), true);
  assert.equal(sameUp([1, 0, 0], [1, 0, 0]), true);
  assert.equal(sameUp([1, 0, 0], undefined), false);
  assert.equal(sameUp([1, 0, 0], [0, 0, 1]), false);
});

test('surfaceQuat turns +Y onto the normal, and is the identity on a floor', () => {
  assert.deepEqual(surfaceQuat([0, 1, 0]), [0, 0, 0, 1]);
  for (const n of NORMALS) {
    const unit = unitUp(n) ?? n;
    const q = surfaceQuat(unit);
    near(Math.hypot(...q), 1, 1e-12);
    nearVec(rotateBy(q, [0, 1, 0]), unit, 1e-6);
  }
});

test('a ceiling turns half a round about Z: ry 0 still looks along +Z, the sides swap', () => {
  const q = surfaceQuat([0, -1, 0]);
  assert.deepEqual(q, [0, 0, 1, 0]);
  nearVec(rotateBy(q, [0, 0, 1]), [0, 0, 1]);
  nearVec(rotateBy(q, [1, 0, 0]), [-1, 0, 0]);
  const f = surfaceFrame([0, -1, 0], 0);
  nearVec(f.forward, [0, 0, 1]);
  nearVec(f.up, [0, -1, 0]);
});

test('on a wall facing +X the facing turns about the normal: ry 0 along +Z, a quarter turn down the wall', () => {
  const at0 = surfaceFrame([1, 0, 0], 0);
  nearVec(at0.forward, [0, 0, 1]);
  const quarter = surfaceFrame([1, 0, 0], Math.PI / 2);
  nearVec(quarter.forward, [0, -1, 0]);
  const back = surfaceFrame([1, 0, 0], -Math.PI / 2);
  nearVec(back.forward, [0, 1, 0]);
});

test('on a floor the facing is the table\'s old one: (sin ry, 0, cos ry)', () => {
  for (const ry of [0, 0.5, -2, Math.PI]) {
    const f = surfaceFrame(undefined, ry);
    nearVec(f.forward, [Math.sin(ry), 0, Math.cos(ry)]);
    nearVec(f.up, [0, 1, 0]);
  }
});

test('the forward of every surface and facing lies in the plane of the surface and is of length one', () => {
  for (const n of NORMALS) {
    const up = unitUp(n) ?? n;
    for (let i = 0; i < 16; i++) {
      const ry = -Math.PI + (i * Math.PI) / 8;
      const f = surfaceFrame(up, ry);
      near(dot(f.forward, up), 0, 1e-6);
      near(length(f.forward), 1, 1e-6);
      // the turn between two facings is the difference of the angles, about the normal
      const g = surfaceFrame(up, ry + 0.3);
      near(dot(f.forward, g.forward), Math.cos(0.3), 1e-6);
    }
  }
});
