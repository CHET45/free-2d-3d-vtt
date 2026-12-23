// engine/core/ray-tree.test.mjs
// The ray tree of a merged mesh gives the same hits as three's own raycast, while testing only the triangles in the
// boxes a ray crosses.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { accelerate, buildRayTree, rayTreeOf } from './ray-tree.ts';

/** A seeded random in [0, 1). */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** A field of boxes, cylinders and a floor, merged like a StaticBatch. */
function field(indexed, seed = 1) {
  const r = rng(seed);
  const parts = [new THREE.PlaneGeometry(40, 40, 8, 8).rotateX(-Math.PI / 2)];
  for (let i = 0; i < 120; i++) {
    const g = r() < 0.5 ? new THREE.BoxGeometry(r() * 2 + 0.1, r() * 3 + 0.1, r() * 2 + 0.1) : new THREE.CylinderGeometry(r(), r() + 0.2, r() * 4 + 0.2, 10);
    g.rotateY(r() * 6).translate(r() * 36 - 18, r() * 3, r() * 36 - 18);
    parts.push(g);
  }
  const merged = mergeGeometries(parts.map((g) => (indexed ? g : g.toNonIndexed())), false);
  merged.computeBoundingSphere();
  return merged;
}

function rays(n, seed = 7) {
  const r = rng(seed);
  return Array.from({ length: n }, () => {
    const from = new THREE.Vector3(r() * 50 - 25, r() * 20 + 0.5, r() * 50 - 25);
    const to = new THREE.Vector3(r() * 40 - 20, r() * 2 - 0.5, r() * 40 - 20);
    return new THREE.Ray(from, to.sub(from).normalize());
  });
}

const key = (h) => `${h.faceIndex}|${h.distance.toFixed(6)}|${h.face.a},${h.face.b},${h.face.c}|${h.face.normal.toArray().map((v) => v.toFixed(5))}|${h.uv?.toArray().map((v) => v.toFixed(5))}|${h.normal?.toArray().map((v) => v.toFixed(5))}`;

function compare(indexed, side, matrix) {
  const material = new THREE.MeshBasicMaterial({ side });
  const plain = new THREE.Mesh(field(indexed), material);
  const fast = new THREE.Mesh(plain.geometry.clone(), material);
  for (const m of [plain, fast]) {
    if (matrix) m.applyMatrix4(matrix);
    m.updateMatrixWorld(true);
  }
  accelerate(fast);
  assert.ok(rayTreeOf(fast));
  const raycaster = new THREE.Raycaster();
  let hits = 0;
  for (const ray of rays(300)) {
    raycaster.ray.copy(ray);
    const want = raycaster.intersectObject(plain).map(key);
    const got = raycaster.intersectObject(fast).map(key);
    assert.deepEqual(got, want);
    hits += want.length;
  }
  assert.ok(hits > 200, `the rays meet the field (${hits})`);
}

test('the same hits as Mesh.raycast: unindexed, front faces only', () => compare(false, THREE.FrontSide));
test('the same hits as Mesh.raycast: indexed, both sides, a moved and scaled mesh', () => {
  compare(true, THREE.DoubleSide, new THREE.Matrix4().compose(new THREE.Vector3(3, 1, -2), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.7, 0)), new THREE.Vector3(1.5, 0.5, 2)));
});
test('the same hits as Mesh.raycast: back faces, and near and far', () => {
  const material = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
  const plain = new THREE.Mesh(field(false, 3), material);
  const fast = new THREE.Mesh(plain.geometry.clone(), material);
  accelerate(fast);
  const raycaster = new THREE.Raycaster();
  raycaster.near = 2;
  raycaster.far = 18;
  for (const ray of rays(200, 11)) {
    raycaster.ray.copy(ray);
    assert.deepEqual(raycaster.intersectObject(fast).map(key), raycaster.intersectObject(plain).map(key));
  }
});

test('a ray straight down tests a few leaves, not the whole mesh', () => {
  const g = field(false);
  const tree = buildRayTree(g);
  assert.equal(tree.count, g.attributes.position.count / 3);
  const all = [...tree.tris].sort((a, b) => a - b);
  assert.deepEqual(all, Array.from({ length: tree.count }, (_, i) => i), 'every triangle in one leaf');
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  accelerate(mesh);
  let read = 0;
  const fromBufferAttribute = THREE.Vector3.prototype.fromBufferAttribute;
  THREE.Vector3.prototype.fromBufferAttribute = function (a, i) { read++; return fromBufferAttribute.call(this, a, i); };
  try {
    new THREE.Raycaster(new THREE.Vector3(1, 30, 2), new THREE.Vector3(0, -1, 0)).intersectObject(mesh);
  } finally {
    THREE.Vector3.prototype.fromBufferAttribute = fromBufferAttribute;
  }
  assert.ok(read > 0 && read < tree.count * 3 / 10, `${read} vertices read of ${tree.count * 3}`);
});

test('a collapsed range is never hit, and hit again once it is back', () => {
  const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2).toNonIndexed();
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  accelerate(mesh);
  const ray = () => new THREE.Raycaster(new THREE.Vector3(0.2, 5, 0.3), new THREE.Vector3(0, -1, 0)).intersectObject(mesh).length;
  assert.equal(ray(), 1);
  const a = g.attributes.position.array;
  const saved = a.slice();
  for (let v = 1; v < 6; v++) a.set(a.subarray(0, 3), v * 3);
  assert.equal(ray(), 0);
  a.set(saved);
  assert.equal(ray(), 1);
});

test('a geometry given another vertex count since falls back to three\'s raycast', () => {
  const mesh = new THREE.Mesh(field(false), new THREE.MeshBasicMaterial());
  accelerate(mesh);
  const bigger = field(false, 5);
  mesh.geometry.setAttribute('position', bigger.attributes.position);
  mesh.geometry.computeBoundingSphere();
  const raycaster = new THREE.Raycaster();
  const plain = new THREE.Mesh(mesh.geometry, mesh.material);
  for (const ray of rays(50)) {
    raycaster.ray.copy(ray);
    assert.equal(raycaster.intersectObject(mesh).length, raycaster.intersectObject(plain).length);
  }
});
