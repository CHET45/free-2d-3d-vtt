// The tag and the parts of a static batch: tagging changes nothing that is merged, and every part names exactly the
// vertices its add() became, with its box before and after its matrix.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { Kit, StaticBatch, cornersOf, partOrder } from './kit.ts';

const wood = new THREE.MeshStandardMaterial({ color: 0x8b5a2b });
const stone = new THREE.MeshStandardMaterial({ color: 0x777777 });

/** The same props, with or without tags. */
function fill(k, tagged) {
  k.tag = tagged ? 'table' : null;
  k.block(1.6, 0.06, 0.9, wood, 1, 0.74, 2, 0.3);
  k.cyl(0.07, 0.1, 0.74, stone, 1, 0, 2, 8);
  k.tag = tagged ? 'crate' : null;
  k.box(0.6, 0.6, 0.6, wood, 3, 0.3, 1, 0.5, 0.2, 0);
  k.span(4, 0, 4, 5, 1, 4.5, stone);
  k.rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 0.5), 0.05, stone, 6);
  k.tag = null;
  k.block(0.2, 0.2, 0.2, wood, 6, 0, 6);
}

/** What a mesh draws: each corner of its triangles in order, welded or not. */
function arrays(group) {
  return group.children.map((m) => {
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    return {
      material: m.material,
      position: Array.from(g.attributes.position.array),
      normal: Array.from(g.attributes.normal.array),
      uv: Array.from(g.attributes.uv.array),
    };
  });
}

test('a batch built with tags draws the same triangles as one without', () => {
  const plain = new StaticBatch();
  fill(new Kit(plain), false);
  const tagged = new StaticBatch();
  fill(new Kit(tagged), true);
  const a = arrays(plain.build('a'));
  const b = arrays(tagged.build('b'));
  assert.equal(a.length, 2);
  assert.deepEqual(b, a);
  assert.ok(plain.parts.every((p) => p.tag === null));
});

test('a mesh of untagged parts is welded part by part: fewer vertices, the same triangles, each part on its own vertices', () => {
  const batch = new StaticBatch();
  const k = new Kit(batch);
  k.box(1, 2, 3, wood, 0, 0, 0);
  k.box(1, 1, 1, wood, 0.5, 0, 0); // touches the first: still two sets of vertices
  k.cyl(0.5, 0.5, 1, wood, 3, 0, 0, 12);
  batch.build('g');
  const [mesh] = new Set(batch.parts.map((p) => p.mesh));
  assert.ok(mesh.geometry.index, 'indexed');
  const [a, b, c] = batch.parts;
  assert.deepEqual([a.count, b.count], [24, 24], 'a box has 24 vertices, not 36');
  assert.deepEqual([a.faceCount, b.faceCount], [12, 12]);
  assert.ok(c.count < c.faceCount * 3, 'the cylinder shares its smooth corners');
  assert.deepEqual([a.start, b.start, c.start], [0, 24, 48]);
  assert.deepEqual([a.faceStart, b.faceStart, c.faceStart], [0, 12, 24]);
  assert.equal(c.start + c.count, mesh.geometry.attributes.position.count);
  assert.equal((c.faceStart + c.faceCount) * 3, mesh.geometry.index.count);
  for (const p of batch.parts) for (const v of cornersOf(p)) assert.ok(v >= p.start && v < p.start + p.count, 'a corner of the part names its own vertex');
  const unwelded = new StaticBatch();
  const u = new Kit(unwelded);
  u.tag = 't';
  u.box(1, 2, 3, wood, 0, 0, 0);
  u.box(1, 1, 1, wood, 0.5, 0, 0);
  u.cyl(0.5, 0.5, 1, wood, 3, 0, 0, 12);
  const drawn = (g) => arrays(g)[0];
  const ug = unwelded.build('u');
  assert.equal(ug.children[0].geometry.index, null, 'a mesh with a tagged part stays unindexed');
  assert.deepEqual(cornersOf(unwelded.parts[1]), Array.from({ length: 36 }, (_, i) => 36 + i));
  const want = drawn(ug);
  const got = drawn(mesh.parent);
  for (const key of ['position', 'normal', 'uv']) {
    assert.equal(got[key].length, want[key].length);
    for (let i = 0; i < got[key].length; i++) assert.ok(Math.abs(got[key][i] - want[key][i]) < 1e-4, `${key} ${i}`);
  }
});

test('a part covers exactly the vertices of its add, in call order per material', () => {
  const batch = new StaticBatch();
  const k = new Kit(batch);
  const geoms = [new THREE.BoxGeometry(1, 2, 3), new THREE.CylinderGeometry(0.5, 0.5, 1, 7), new THREE.BoxGeometry(0.3, 0.3, 0.3)];
  const mats = [wood, stone, wood];
  const where = [[1, 0, 0, 0.4], [0, 2, 1, 0], [-2, 0.5, 3, 1.1]];
  k.tag = 'a';
  k.add(geoms[0], mats[0], ...where[0]);
  k.tag = 'b';
  k.add(geoms[1], mats[1], ...where[1]);
  k.tag = null;
  k.add(geoms[2], mats[2], ...where[2]);
  const group = batch.build('g');
  assert.equal(batch.parts.length, 3);
  assert.deepEqual(batch.parts.map((p) => p.tag), ['a', null, 'b']);
  const byTag = new Map(batch.parts.map((p) => [p.tag, p]));
  const order = ['a', 'b', null];
  geoms.forEach((g, i) => {
    const part = byTag.get(order[i]);
    const o = new THREE.Object3D();
    o.position.set(where[i][0], where[i][1], where[i][2]);
    o.rotation.set(0, where[i][3], 0, 'YXZ');
    o.updateMatrix();
    const expected = g.toNonIndexed().applyMatrix4(o.matrix).attributes.position.array;
    assert.equal(part.count, expected.length / 3);
    assert.equal(part.mesh.material, mats[i]);
    assert.ok(group.children.includes(part.mesh));
    const got = part.mesh.geometry.attributes.position.array.slice(part.start * 3, (part.start + part.count) * 3);
    assert.equal(got.length, expected.length);
    for (let j = 0; j < got.length; j++) assert.ok(Math.abs(got[j] - expected[j]) < 1e-6);
    const box = new THREE.Box3().setFromArray(expected);
    assert.ok(part.box.min.distanceTo(box.min) < 1e-6 && part.box.max.distanceTo(box.max) < 1e-6);
  });
  // the ranges of one mesh follow each other without a gap
  const woods = batch.parts.filter((p) => p.mesh.material === wood);
  assert.equal(woods[0].start, 0);
  assert.equal(woods[1].start, woods[0].count);
  assert.equal(woods[1].start + woods[1].count, woods[0].mesh.geometry.attributes.position.count);
  // call order over materials
  assert.ok(partOrder(byTag.get('a')) < partOrder(byTag.get('b')));
  assert.ok(partOrder(byTag.get('b')) < partOrder(byTag.get(null)));
});

test('a part keeps its local box, its matrix and round', () => {
  const batch = new StaticBatch();
  const k = new Kit(batch);
  k.push(10, 0, 0);
  k.tag = 'p';
  k.block(2, 1, 0.5, wood, 1, 0, 2, 0.6);
  k.cyl(0.3, 0.4, 1.2, stone, 0, 0, 0, 10);
  k.rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 0, 0), 0.1, wood, 6);
  k.pop();
  batch.build('g');
  const order = [...batch.parts].sort((a, b) => partOrder(a) - partOrder(b));
  const [box, cyl, rod] = order;
  assert.deepEqual(box.local.min.toArray().map((v) => +v.toFixed(6)), [-1, -0.5, -0.25]);
  assert.deepEqual(box.local.max.toArray().map((v) => +v.toFixed(6)), [1, 0.5, 0.25]);
  const pos = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  box.matrix.decompose(pos, q, s);
  assert.deepEqual(pos.toArray().map((v) => +v.toFixed(6)), [11, 0.5, 2]);
  assert.ok(Math.abs(new THREE.Euler().setFromQuaternion(q, 'YXZ').y - 0.6) < 1e-6);
  assert.equal(box.round, false);
  assert.equal(cyl.round, true);
  // three puts the first vertex of a ring on +z: that extent is the full radius
  assert.ok(Math.abs(cyl.local.max.z - 0.4) < 1e-6 && Math.abs(cyl.local.max.y - 0.6) < 1e-6);
  // a rod is a cylinder in its own frame; the matrix tilts it, which the footprint reads
  assert.equal(rod.round, true);
  assert.ok(Math.abs(new THREE.Vector3().setFromMatrixColumn(rod.matrix, 1).y) < 1e-6);
  assert.ok(order.every((p) => p.tag === 'p'));
});

test('a kit cylinder is round whatever its number of segments, a cone too', () => {
  for (const seg of [3, 5, 7, 8, 9, 12]) {
    const batch = new StaticBatch();
    new Kit(batch).cyl(0.5, 0.5, 1, stone, 0, 0, 0, seg).cyl(0.2, 0.6, 1, stone, 2, 0, 0, seg);
    batch.build('g');
    assert.deepEqual(batch.parts.map((p) => p.round), [true, true], `seg ${seg}`);
  }
});

test('a cylinder moved off its axis or tilted a little is not round', () => {
  const batch = new StaticBatch();
  batch.add(new THREE.CylinderGeometry(0.3, 0.3, 1, 7).translate(0.1, 0, 0), wood, new THREE.Matrix4());
  batch.add(new THREE.CylinderGeometry(0.3, 0.3, 1, 7).rotateZ(0.05), wood, new THREE.Matrix4());
  batch.build('g');
  assert.deepEqual(batch.parts.map((p) => p.round), [false, false]);
});

test('a cylinder its maker laid on its side is not round', () => {
  const batch = new StaticBatch();
  batch.add(new THREE.CylinderGeometry(0.1, 0.1, 1, 8).rotateX(Math.PI / 2), wood, new THREE.Matrix4());
  batch.build('g');
  assert.equal(batch.parts[0].round, false);
});

test('a batch without tags builds the meshes it built before: one per material, shadows as asked', () => {
  const batch = new StaticBatch();
  const k = new Kit(batch);
  fill(k, false);
  const group = batch.build('g', { castShadow: false });
  assert.equal(group.name, 'g');
  assert.deepEqual(group.children.map((m) => m.material), [wood, stone]);
  assert.ok(group.children.every((m) => m.castShadow === false && m.receiveShadow === true && m.matrixAutoUpdate === false));
  assert.ok(group.children.every((m) => m.geometry.boundingSphere !== null && m.geometry.index !== null), 'welded');
});

test('a model gives the same shape whether its numbers are plain, packed or interleaved', () => {
  const shape = new THREE.BoxGeometry(1, 2, 3).toNonIndexed();
  shape.deleteAttribute('uv');
  const positions = shape.attributes.position.array;
  const normals = shape.attributes.normal.array;
  const count = shape.attributes.position.count;
  const merged = (geometry) => {
    const batch = new StaticBatch();
    new Kit(batch).model(new THREE.Mesh(geometry, wood), 1, 0, 2, 0.5);
    const mesh = batch.build('m').children[0];
    return [...mesh.geometry.attributes.position.array].map((v) => Math.round(v * 1e3) / 1e3);
  };
  const plain = new THREE.BufferGeometry();
  plain.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  plain.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  const interleaved = new THREE.BufferGeometry();
  const both = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) both.set([...positions.slice(i * 3, i * 3 + 3), ...normals.slice(i * 3, i * 3 + 3)], i * 6);
  const buffer = new THREE.InterleavedBuffer(both, 6);
  interleaved.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  interleaved.setAttribute('normal', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
  const packed = new THREE.BufferGeometry();
  packed.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  packed.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(normals, (v) => Math.round(v * 127)), 3, true));
  packed.setIndex([...Array(count).keys()]);
  const want = merged(plain);
  assert.ok(want.length > 0);
  assert.deepEqual(merged(interleaved), want);
  assert.deepEqual(merged(packed), want);
});
