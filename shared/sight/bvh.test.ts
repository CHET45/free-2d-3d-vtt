import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../model.ts';
import { mulberry32 } from '../rng.ts';
import { buildBvh } from './bvh.ts';
import { firstHitFacing, indexTriangles, segmentBlocker } from './tris.ts';
import { bruteBlocked, sceneKit } from './testkit.ts';

function randomScene(seed: number, boxes: number): Float32Array {
  const rnd = mulberry32(seed);
  const kit = sceneKit();
  for (let i = 0; i < boxes; i++) {
    const x = rnd() * 40 - 20, y = rnd() * 10, z = rnd() * 40 - 20;
    kit.box([x, y, z], [x + 0.2 + rnd() * 4, y + 0.2 + rnd() * 3, z + 0.2 + rnd() * 4]);
  }
  kit.cylinder([0, 0, 0], 3, 6, 24);
  return kit.triangles();
}

test('every primitive sits in exactly one leaf and leaves hold their primitives', () => {
  const tris = randomScene(1, 300);
  const index = indexTriangles(tris);
  const { bvh } = index;
  const seen = new Uint8Array(index.count);
  for (let node = 0; node < bvh.nodes; node++) {
    const n = bvh.count[node];
    if (n === 0) continue;
    for (let k = bvh.first[node]; k < bvh.first[node] + n; k++) {
      seen[bvh.order[k]]++;
      // The triangle's vertices lie within the leaf box
      const src = index.source[k] * 9;
      for (let v = 0; v < 3; v++) {
        for (let a = 0; a < 3; a++) {
          const c = tris[src + v * 3 + a];
          assert.ok(c >= bvh.box[node * 6 + a] - 1e-9 && c <= bvh.box[node * 6 + 3 + a] + 1e-9);
        }
      }
    }
  }
  assert.ok(seen.every((s) => s === 1));
});

test('a child box lies inside its parent box', () => {
  const index = indexTriangles(randomScene(2, 200));
  const { bvh } = index;
  for (let node = 0; node < bvh.nodes; node++) {
    if (bvh.count[node] !== 0) continue;
    for (const child of [bvh.first[node], bvh.first[node] + 1]) {
      for (let a = 0; a < 3; a++) {
        assert.ok(bvh.box[child * 6 + a] >= bvh.box[node * 6 + a]);
        assert.ok(bvh.box[child * 6 + 3 + a] <= bvh.box[node * 6 + 3 + a]);
      }
    }
  }
});

test('segment queries agree with brute force on random segments', () => {
  const tris = randomScene(3, 250);
  const index = indexTriangles(tris);
  const rnd = mulberry32(99);
  let blocked = 0;
  for (let i = 0; i < 3000; i++) {
    const a: Vec3 = [rnd() * 50 - 25, rnd() * 14 - 1, rnd() * 50 - 25];
    const b: Vec3 = [rnd() * 50 - 25, rnd() * 14 - 1, rnd() * 50 - 25];
    const want = bruteBlocked(tris, a, b);
    const got = segmentBlocker(index, a[0], a[1], a[2], b[0], b[1], b[2], -1) >= 0;
    assert.equal(got, want, `segment ${i}`);
    if (want) blocked++;
  }
  // The scene is neither empty nor solid
  assert.ok(blocked > 300 && blocked < 2700, `blocked ${blocked}`);
});

test('a hint triangle that blocks is returned at once, a wrong hint changes nothing', () => {
  const kit = sceneKit();
  kit.box([-1, 0, -5], [1, 3, -4]);
  kit.box([-1, 0, 4], [1, 3, 5]);
  const index = indexTriangles(kit.triangles());
  const hit = segmentBlocker(index, 0, 1, 0, 0, 1, -10, -1);
  assert.ok(hit >= 0);
  assert.equal(segmentBlocker(index, 0, 1.1, 0, 0.1, 1, -10, hit), hit);
  assert.ok(segmentBlocker(index, 0, 1, 0, 0, 1, 10, hit) >= 0);
  assert.equal(segmentBlocker(index, 0, 1, 0, 10, 1, 0, hit), -1);
});

test('axis-aligned segments that start on a node plane are not lost', () => {
  const kit = sceneKit();
  kit.box([0, 0, 0], [1, 1, 1]);
  kit.box([3, 0, 0], [4, 1, 1]);
  const tris = kit.triangles();
  const index = indexTriangles(tris);
  // Runs exactly in the plane y = 1 of both boxes' tops (a node plane): the answer is the brute-force one
  assert.equal(segmentBlocker(index, -1, 1, 0.5, 5, 1, 0.5, -1) >= 0, bruteBlocked(tris, [-1, 1, 0.5], [5, 1, 0.5]));
  // Runs in the plane z = 1 of their sides, through them along x
  assert.equal(segmentBlocker(index, -1, 0.5, 1, 5, 0.5, 1, -1) >= 0, bruteBlocked(tris, [-1, 0.5, 1], [5, 0.5, 1]));
  assert.equal(segmentBlocker(index, -1, 1.01, 0.5, 5, 1.01, 0.5, -1), -1);
  assert.ok(segmentBlocker(index, 2, 0.5, 0.5, 5, 0.5, 0.5, -1) >= 0);
  assert.equal(segmentBlocker(index, 2, 0.5, 0.5, 2.9, 0.5, 0.5, -1), -1);
});

test('the first hit tells a front face from a back face', () => {
  const kit = sceneKit();
  kit.box([0, 0, 0], [2, 2, 2]);
  const index = indexTriangles(kit.triangles());
  // From outside towards the box: front; from inside outwards: back; past it: nothing
  assert.equal(firstHitFacing(index, -1, 1, 1, 5, 1, 1), 1);
  assert.equal(firstHitFacing(index, 1, 1, 1, 5, 1, 1), -1);
  assert.equal(firstHitFacing(index, -1, 3, 1, 5, 3, 1), 0);
});

test('a two-sided plane counts as a front face from both sides', () => {
  const kit = sceneKit();
  const quad: Vec3[] = [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]];
  kit.plane(quad, [0, 1, 0]);
  kit.plane(quad, [0, -1, 0]);
  const index = indexTriangles(kit.triangles());
  assert.equal(firstHitFacing(index, 0.2, 0, 0.3, 0.2, 5, 0.3), 1);
  assert.equal(firstHitFacing(index, 0.2, 5, 0.3, 0.2, 0, 0.3), 1);
});

test('degenerate input: no triangles, one triangle, identical triangles', () => {
  const empty = indexTriangles(new Float32Array(0));
  assert.equal(segmentBlocker(empty, 0, 0, 0, 1, 1, 1, -1), -1);
  const one = indexTriangles(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]));
  assert.ok(segmentBlocker(one, 0.2, 1, 0.2, 0.2, -1, 0.2, -1) >= 0);
  const same = new Float32Array(9 * 50);
  for (let i = 0; i < 50; i++) same.set([0, 0, 0, 1, 0, 0, 0, 0, 1], i * 9);
  const many = indexTriangles(same);
  assert.ok(segmentBlocker(many, 0.2, 1, 0.2, 0.2, -1, 0.2, -1) >= 0);
  assert.equal(segmentBlocker(many, 2, 1, 2, 2, -1, 2, -1), -1);
});

test('buildBvh over boxes keeps every box', () => {
  const bounds = new Float64Array([0, 0, 0, 1, 1, 1, 5, 5, 5, 6, 6, 6, -3, 0, 0, -2, 1, 1]);
  const bvh = buildBvh(bounds, 1);
  assert.deepEqual([...bvh.order].sort(), [0, 1, 2]);
  assert.deepEqual([...bvh.box.subarray(0, 6)], [-3, 0, 0, 6, 6, 6]);
});

test('segments through the shared vertices and edges of a turned one-layer wall are all blocked', () => {
  // A vertical plane turned 37°, cut into 0.37 m quads, stored as float32 like any sight geometry
  const yaw = (37 * Math.PI) / 180;
  const ux = Math.cos(yaw), uz = -Math.sin(yaw);
  const n = 12, step = 0.37;
  const at = (i: number, j: number): Vec3 => [Math.fround(i * step * ux), Math.fround(j * step), Math.fround(i * step * uz)];
  const kit = sceneKit();
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) kit.plane([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], [-uz, 0, ux]);
  }
  const index = indexTriangles(kit.triangles());
  const rnd = mulberry32(17);
  const aims: Vec3[] = [];
  for (let i = 1; i < n; i++) {
    for (let j = 1; j < n; j++) {
      const v = at(i, j), r = at(i + 1, j), u = at(i, j + 1), d = at(i + 1, j + 1);
      aims.push(v);
      // The middles of the vertical, horizontal and diagonal seams next to it
      aims.push([(v[0] + u[0]) / 2, (v[1] + u[1]) / 2, (v[2] + u[2]) / 2]);
      aims.push([(v[0] + r[0]) / 2, (v[1] + r[1]) / 2, (v[2] + r[2]) / 2]);
      aims.push([(v[0] + d[0]) / 2, (v[1] + d[1]) / 2, (v[2] + d[2]) / 2]);
    }
  }
  let leaks = 0, total = 0;
  for (const p of aims) {
    for (let k = 0; k < 40; k++) {
      // A random direction that crosses the plane, through the aimed point exactly
      const w: Vec3 = [rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2];
      const a: Vec3 = [p[0] + w[0], p[1] + w[1], p[2] + w[2]];
      const b: Vec3 = [p[0] - w[0], p[1] - w[1], p[2] - w[2]];
      if (Math.abs(w[0] * -uz + w[2] * ux) < 0.05) continue;
      total++;
      if (segmentBlocker(index, a[0], a[1], a[2], b[0], b[1], b[2], -1) < 0) leaks++;
    }
  }
  assert.ok(total > 10000);
  assert.equal(leaks, 0, `${leaks} of ${total} segments leaked through seams`);
});
