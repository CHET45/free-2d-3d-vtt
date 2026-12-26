// The work of three on a big geometry in steps: the same numbers, and no step that a page would feel.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxSteps, EACH, mergeSteps, normalSteps, plainSteps, sphereSteps, transformSteps, unindexSteps, weldSteps } from './geometry-steps.ts';
import { Kit, StaticBatch } from './kit.ts';
import { buildRayTree, rayTreeSteps } from './ray-tree.ts';
import { drain } from './steps.ts';

/** Hills of 2·side² triangles; `odd`: numbers of every kind a file may hold. */
function hills(side: number, odd = false): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(20, 20, side, side);
  const { position } = g.attributes;
  for (let i = 0; i < position.count; i++) position.setZ(i, Math.sin(i * 0.37) * 2);
  g.computeVertexNormals();
  if (odd) for (const [i, x] of [[4, -0], [7, NaN], [11, 3e9], [12, -0.00003], [15, 1e-9]]) position.setX(i, x);
  return g;
}
const SIDE = 130; // 101 400 corners, over any step
const numbersOf = (g: THREE.BufferGeometry): unknown => ({
  index: g.index && [g.index.array.constructor.name, Array.from(g.index.array)],
  attributes: Object.fromEntries(Object.entries(g.attributes).map(([name, a]) => [name, [a.itemSize, a.normalized, a.array.constructor.name, Array.from(a.array)]])),
});
const MATRIX = new THREE.Matrix4().compose(new THREE.Vector3(3, -2, 7), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1, -0.2)), new THREE.Vector3(1, 2, 0.5));

/** The result and the number of steps it took. */
function counted<T>(steps: Generator<unknown, T, void>): [T, number] {
  for (let n = 0; ; n++) {
    const r = steps.next();
    if (r.done) return [r.value, n];
  }
}

for (const [what, side] of [['small', 6], ['big', SIDE]] as const) {
  test(`a ${what} geometry comes out as three makes it`, () => {
    const g = hills(side, true);
    const loose = g.toNonIndexed();
    const alike = (steps: Generator<void, THREE.BufferGeometry | null | void, void>, want: THREE.BufferGeometry, of?: THREE.BufferGeometry): void => {
      const [got, n] = counted(steps);
      assert.deepEqual(numbersOf(got || of!), numbersOf(want));
      assert.equal(n > 0, side === SIDE, `${n} steps`);
    };
    alike(unindexSteps(g), loose);
    const [mine, theirs] = [loose.clone(), loose.clone().applyMatrix4(MATRIX)];
    alike(transformSteps(mine, MATRIX), theirs, mine);
    const [bare, lit] = [loose.clone(), loose.clone()];
    for (const x of [bare, lit]) x.deleteAttribute('normal');
    lit.computeVertexNormals();
    alike(normalSteps(bare), lit, bare);
    const plain = hills(side).toNonIndexed();
    const [box] = counted(boxSteps(plain.attributes.position));
    assert.deepEqual(box, new THREE.Box3().setFromBufferAttribute(plain.attributes.position as THREE.BufferAttribute));
    const same = plain.clone();
    drain(sphereSteps(plain));
    same.computeBoundingSphere();
    assert.deepEqual(plain.boundingSphere, same.boundingSphere);
  });
}

test('the same points are welded as three welds them, whatever their numbers', () => {
  for (const g of [hills(SIDE, true).toNonIndexed(), hills(9, true).toNonIndexed(), hills(200).toNonIndexed(), new THREE.BoxGeometry(1, 2, 3, 20, 20, 20).toNonIndexed()]) {
    const [welded, steps] = counted(weldSteps(g));
    assert.deepEqual(numbersOf(welded), numbersOf(mergeVertices(g)));
    if (g.attributes.position.count > EACH) assert.ok(steps > 1);
  }
  // packed numbers are three's own to read
  const packed = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(Int16Array.from({ length: 900 }, (_, i) => (i % 90) * 300), 3, true));
  assert.deepEqual(numbersOf(drain(weldSteps(packed))), numbersOf(mergeVertices(packed)));
});

test('geometries are joined as three joins them, and those that do not match are refused', () => {
  const parts = [hills(SIDE), hills(4), hills(SIDE).applyMatrix4(MATRIX)];
  assert.deepEqual(numbersOf(drain(mergeSteps(parts))!), numbersOf(mergeGeometries(parts)));
  const loose = parts.map((g) => g.toNonIndexed());
  assert.deepEqual(numbersOf(drain(mergeSteps(loose))!), numbersOf(mergeGeometries(loose)));
  const small = [hills(3), hills(4)];
  assert.deepEqual(numbersOf(drain(mergeSteps(small))!), numbersOf(mergeGeometries(small)));
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal(drain(mergeSteps([hills(3), loose[1]])), null);
  } finally {
    console.error = error;
  }
});

test('an attribute is read as plain numbers, however the file keeps it', () => {
  const n = EACH + 5;
  const packed = new THREE.BufferAttribute(Uint8Array.from({ length: n * 3 }, (_, i) => i % 256), 3, true);
  const [color, steps] = counted(plainSteps(packed, n, 4));
  assert.ok(steps > 0);
  assert.deepEqual([color.getX(9), color.getY(9), color.getZ(9), color.getW(9)], [27 / 255, 28 / 255, 29 / 255, 1].map(Math.fround));
  const among = new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(Float32Array.from({ length: 40 }, (_, i) => i), 8), 2, 3);
  assert.deepEqual(Array.from(drain(plainSteps(among, 5, 2)).array), [3, 4, 11, 12, 19, 20, 27, 28, 35, 36]);
  assert.deepEqual(Array.from(drain(plainSteps(undefined, 1, 4)).array), [1, 1, 1, 1]);
});

test('the tree of rays is the same in steps', () => {
  const g = hills(SIDE);
  const [tree, steps] = counted(rayTreeSteps(g));
  assert.ok(steps > 10);
  assert.deepEqual(tree, buildRayTree(g));
});

test('a mesh of a hundred thousand triangles goes into the scene in many small steps, and comes out as if in one', () => {
  const model = new THREE.Mesh(hills(230), new THREE.MeshStandardMaterial());
  model.scale.x = -1;
  const run = (): [THREE.Group, number] => {
    const batch = new StaticBatch();
    const [, a] = counted(new Kit(batch).modelSteps(model, 1, 2, 3, 0.5, 2));
    const [group, b] = counted(batch.steps('hills'));
    return [group, Math.min(a, b)];
  };
  const [group, steps] = run();
  assert.ok(steps > 20, `${steps} steps`);
  const at = new StaticBatch();
  new Kit(at).model(model, 1, 2, 3, 0.5, 2);
  const whole = at.build('hills');
  assert.deepEqual(numbersOf((group.children[0] as THREE.Mesh).geometry), numbersOf((whole.children[0] as THREE.Mesh).geometry));
});
