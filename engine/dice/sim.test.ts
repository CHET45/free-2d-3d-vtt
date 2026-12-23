import assert from 'node:assert/strict';
import { test } from 'node:test';
import { qrot } from './math.ts';
import { SHAPE_KINDS, shapeOf, type Shape } from './shapes.ts';
import { SIM_CAP, poseAt, simulate, type Bounds } from './sim.ts';

const TRAY: Bounds = { minX: -8, maxX: 8, minZ: -3.5, maxZ: 3.5 };

function lastPose(r: ReturnType<typeof simulate>, i: number): { p: number[]; q: number[] } {
  const p = [0, 0, 0];
  const q = [0, 0, 0, 1];
  poseAt(r, i, r.duration, p, q);
  return { p, q };
}

function assertRests(s: Shape, p: number[], q: number[], b: Bounds, what: string): void {
  const ys = s.verts.map((v) => qrot(q, v)[1] + p[1]);
  assert.ok(Math.abs(Math.min(...ys)) < 1e-3, `${what}: lies on the floor (${Math.min(...ys)})`);
  const down = Math.min(...s.faces.map((f) => qrot(q, f.normal)[1]));
  assert.ok(down < -0.9999, `${what}: flat on a face (${down})`);
  for (const v of s.verts) {
    const w = qrot(q, v);
    assert.ok(w[0] + p[0] >= b.minX - 1e-3 && w[0] + p[0] <= b.maxX + 1e-3, `${what}: inside x`);
    assert.ok(w[2] + p[2] >= b.minZ - 1e-3 && w[2] + p[2] <= b.maxZ + 1e-3, `${what}: inside z`);
  }
}

test('one die of each kind: 200 seeded throws come to rest flat inside the tray within the cap', () => {
  for (const kind of SHAPE_KINDS) {
    const s = shapeOf(kind);
    let forced = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const quality = seed % 4 === 0 ? 'low' : 'high';
      const r = simulate({ shapes: [s], seed, bounds: TRAY, quality });
      assert.ok(r.duration <= SIM_CAP[quality] + 1e-9, `d${kind} seed ${seed}: ${r.duration} s`);
      const { p, q } = lastPose(r, 0);
      assertRests(s, p, q, TRAY, `d${kind} seed ${seed}`);
      // the face index the result reports is the one that is up (down for the d4)
      const y = qrot(q, s.faces[r.ups[0]].normal)[1];
      assert.ok(s.readDown ? y < -0.9999 : y > 0.9, `d${kind} seed ${seed}: reported face`);
      if (r.forced[0]) forced++;
    }
    // a throw that has to be snapped at the cap is the exception, not the rule
    assert.ok(forced <= 20, `d${kind}: ${forced} of 200 throws were snapped at the cap`);
  }
});

test('a throw is deterministic: the same seed gives the same motion', () => {
  const shapes = [shapeOf(20), shapeOf(6), shapeOf(4)];
  const a = simulate({ shapes, seed: 77, bounds: TRAY, quality: 'high' });
  const b = simulate({ shapes, seed: 77, bounds: TRAY, quality: 'high' });
  assert.equal(a.frames, b.frames);
  a.poses.forEach((p, i) => assert.deepEqual([...p], [...b.poses[i]]));
  const c = simulate({ shapes, seed: 78, bounds: TRAY, quality: 'high' });
  assert.notDeepEqual([...a.poses[0]], [...c.poses[0]]);
});

test('thirty dice at once rest apart, inside the tray, within the cap', () => {
  const kinds = [4, 6, 8, 10, 12, 20] as const;
  const shapes = Array.from({ length: 30 }, (_, i) => shapeOf(kinds[i % kinds.length]));
  const wide: Bounds = { minX: -16, maxX: 16, minZ: -7, maxZ: 7 };
  for (const seed of [1, 2, 3]) {
    const r = simulate({ shapes, seed, bounds: wide, quality: 'high' });
    assert.ok(r.duration <= SIM_CAP.high + 1e-9);
    const poses = shapes.map((s, i) => lastPose(r, i));
    poses.forEach(({ p, q }, i) => assertRests(shapes[i], p, q, wide, `die ${i}`));
    for (let i = 0; i < poses.length; i++) {
      for (let j = i + 1; j < poses.length; j++) {
        const d = Math.hypot(poses[i].p[0] - poses[j].p[0], poses[i].p[2] - poses[j].p[2]);
        assert.ok(d > 1.2, `dice ${i} and ${j} overlap (${d.toFixed(2)})`);
      }
    }
  }
});

test('the low preset bounces less and ends sooner', () => {
  let high = 0;
  let low = 0;
  let highT = 0;
  let lowT = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const h = simulate({ shapes: [shapeOf(20), shapeOf(6)], seed, bounds: TRAY, quality: 'high' });
    const l = simulate({ shapes: [shapeOf(20), shapeOf(6)], seed, bounds: TRAY, quality: 'low' });
    high += h.bounces;
    low += l.bounces;
    highT += h.duration;
    lowT += l.duration;
  }
  assert.ok(low < high * 0.8, `bounces: low ${low}, high ${high}`);
  assert.ok(lowT < highT, `time: low ${lowT.toFixed(1)}, high ${highT.toFixed(1)}`);
});

test('poseAt holds the first pose before the start and the last after the end', () => {
  const r = simulate({ shapes: [shapeOf(8)], seed: 5, bounds: TRAY, quality: 'high' });
  const p0 = [0, 0, 0];
  const q0 = [0, 0, 0, 1];
  poseAt(r, 0, -1, p0, q0);
  assert.deepEqual(p0, [...r.poses[0].slice(0, 3)]);
  const pEnd = [0, 0, 0];
  const qEnd = [0, 0, 0, 1];
  poseAt(r, 0, r.duration + 5, pEnd, qEnd);
  const last = (r.frames - 1) * 7;
  assert.deepEqual(pEnd, [...r.poses[0].slice(last, last + 3)]);
});

test('dice at rest from another throw are obstacles: new dice come to rest clear of them', () => {
  // a row of resting dice across the middle of the tray, as a throw snapped early leaves them
  const obstacles = [-6, -3, 0, 3, 6].map((x) => ({ x, z: 0, r: 0.95 }));
  const shapes = [shapeOf(20), shapeOf(6), shapeOf(8), shapeOf(12)];
  for (let seed = 1; seed <= 40; seed++) {
    const r = simulate({ shapes, seed, bounds: TRAY, quality: seed % 2 ? 'high' : 'low', obstacles });
    shapes.forEach((s, i) => {
      const { p, q } = lastPose(r, i);
      assertRests(s, p, q, TRAY, `seed ${seed} die ${i}`);
      for (const o of obstacles) {
        const d = Math.hypot(p[0] - o.x, p[2] - o.z);
        assert.ok(d > o.r + s.radius * 0.85 - 0.05, `seed ${seed} die ${i} rests inside an obstacle (${d.toFixed(2)})`);
      }
    });
  }
});
