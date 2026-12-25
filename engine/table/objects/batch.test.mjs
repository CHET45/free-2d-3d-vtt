// The merged meshes of resting objects: one per level, material kind and `walk`, rebuilt at most once per flush,
// heavy shapes in batches of their own, the ghost kind, wear darkening the colours, and the owner of a face.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBatches, createObjectMaterials, WEAR_DARK } from './batch.ts';
import { buildShape, shapeVerts } from './shapes.ts';
import { HEAVY_VERTS } from './budget.ts';

const crate = buildShape({ kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#808080' }] });
const lamp = buildShape({
  kind: 'parts',
  parts: [
    { kind: 'cyl', r: 0.1, h: 1, at: [0, 0, 0], color: '#404040', mat: 'metal' },
    { kind: 'box', size: [0.3, 0.3, 0.3], at: [0, 1, 0], color: '#ffffff', mat: 'glass' },
  ],
});
const drawing = buildShape({
  kind: 'tube',
  pts: Array.from({ length: 30 }, (_, i) => [i * 0.1, 0.2, Math.sin(i / 2) * 0.3]),
  r: 0.05,
  color: '#aa3300',
});

function bench() {
  const root = new THREE.Group();
  const groups = new Map();
  const container = (level, walk) => {
    const k = `${level}|${walk}`;
    let g = groups.get(k);
    if (!g) {
      g = new THREE.Group();
      g.name = k;
      root.add(g);
      groups.set(k, g);
    }
    return g;
  };
  const mats = createObjectMaterials({});
  const batches = createBatches({ container, material: (kind) => mats.material(kind) });
  return { root, batches, mats, container };
}

const at = (x, z = 0) => new THREE.Matrix4().makeTranslation(x, 0, z);
const entry = (id, extra = {}) => ({ id, level: 'ground', walk: false, ghost: false, wear: 0, matrix: at(0), meshes: crate, ...extra });
const kinds = (batches) => batches.meshes().map((m) => `${m.userData.level}|${m.userData.kind}|${m.userData.walk}|${m.userData.heavy}`).sort();

test('one batch per level, material kind and walk', () => {
  const { batches } = bench();
  batches.set(entry('a'));
  batches.set(entry('b', { matrix: at(2) }));
  batches.set(entry('c', { walk: true }));
  batches.set(entry('d', { level: 'up' }));
  batches.set(entry('e', { meshes: lamp }));
  assert.equal(batches.meshes().length, 0, 'nothing is built before the flush');
  assert.equal(batches.flush(), true);
  assert.deepEqual(kinds(batches), [
    'ground|glass|false|false', 'ground|matte|false|false', 'ground|matte|true|false', 'ground|metal|false|false', 'up|matte|false|false',
  ]);
  const matte = batches.meshes().find((m) => m.userData.kind === 'matte' && !m.userData.walk && m.userData.level === 'ground');
  assert.equal(matte.geometry.getAttribute('position').count, 2 * shapeVerts(crate));
  assert.equal(batches.flush(), false, 'nothing changed');
});

test('many changes rebuild each batch once per flush', () => {
  const { batches } = bench();
  for (let i = 0; i < 300; i++) batches.set(entry(`o${i}`, { matrix: at(i % 20, Math.floor(i / 20)) }));
  batches.flush();
  assert.equal(batches.stats().rebuilds, 1);
  assert.equal(batches.meshes().length, 1, 'three hundred plain crates are one draw call');
  for (let i = 0; i < 50; i++) batches.set(entry(`o${i}`, { matrix: at(i % 20, 30) }));
  batches.remove('o299');
  batches.flush();
  assert.equal(batches.stats().rebuilds, 2);
  assert.equal(batches.meshes()[0].geometry.getAttribute('position').count, 299 * shapeVerts(crate));
});

test('a heavy shape goes into a batch of its own, which a change of a plain object does not rebuild', () => {
  assert.ok(shapeVerts(drawing) > HEAVY_VERTS);
  const { batches } = bench();
  batches.set(entry('crate'));
  batches.set(entry('drawing', { meshes: drawing }));
  batches.flush();
  assert.deepEqual(kinds(batches), ['ground|matte|false|false', 'ground|matte|false|true']);
  const heavy = batches.meshes().find((m) => m.userData.heavy);
  const before = heavy.geometry;
  batches.set(entry('crate', { matrix: at(3) }));
  batches.flush();
  assert.equal(batches.meshes().find((m) => m.userData.heavy).geometry, before, 'the heavy batch kept its geometry');
  assert.equal(batches.stats().rebuilds, 3);
});

test('a rebuild copies the kept geometry and never changes it', () => {
  const { batches } = bench();
  const before = Array.from(crate[0].geometry.getAttribute('position').array);
  batches.set(entry('a', { matrix: at(5) }));
  batches.flush();
  assert.deepEqual(Array.from(crate[0].geometry.getAttribute('position').array), before);
  const box = new THREE.Box3().setFromBufferAttribute(batches.meshes()[0].geometry.getAttribute('position'));
  assert.ok(Math.abs(box.min.x - 4.5) < 1e-6 && Math.abs(box.max.x - 5.5) < 1e-6);
});

test('hidden objects go into the ghost batch whatever their material', () => {
  const { batches, mats } = bench();
  batches.set(entry('seen'));
  batches.set(entry('secret', { ghost: true, meshes: lamp }));
  batches.flush();
  assert.deepEqual(kinds(batches), ['ground|ghost|false|false', 'ground|matte|false|false']);
  const ghost = batches.meshes().find((m) => m.userData.kind === 'ghost');
  assert.equal(ghost.material, mats.material('ghost'));
  assert.equal(ghost.material.transparent, true);
  assert.ok(Math.abs(ghost.material.opacity - 0.45) < 1e-9);
  assert.equal(ghost.castShadow, false);
  batches.remove('secret');
  batches.flush();
  assert.deepEqual(kinds(batches), ['ground|matte|false|false'], 'an empty batch leaves the scene');
});

test('glass is transparent, writes no depth and casts no shadow; glow is unlit', () => {
  const { batches, mats } = bench();
  batches.set(entry('lamp', { meshes: lamp }));
  batches.flush();
  const glass = batches.meshes().find((m) => m.userData.kind === 'glass');
  assert.equal(glass.material.transparent, true);
  assert.equal(glass.material.depthWrite, false);
  assert.equal(glass.castShadow, false);
  assert.ok(mats.material('glow') instanceof THREE.MeshBasicMaterial);
});

test('wear darkens the colours of the batch and weighs the cracks', () => {
  const { batches } = bench();
  const colourOf = (wear) => {
    batches.set(entry('a', { wear }));
    batches.flush();
    const g = batches.meshes()[0].geometry;
    return { r: g.getAttribute('color').getX(0), wear: g.getAttribute('wear').getX(0) };
  };
  const base = colourOf(0);
  const worn = colourOf(1);
  const bad = colourOf(2);
  assert.ok(Math.abs(worn.r - base.r * WEAR_DARK[1]) < 1e-6);
  assert.ok(Math.abs(bad.r - base.r * WEAR_DARK[2]) < 1e-6);
  assert.ok(Math.abs(WEAR_DARK[1] - 0.88) < 1e-9 && Math.abs(WEAR_DARK[2] - 0.72) < 1e-9);
  assert.ok(base.wear === 0 && worn.wear > 0 && bad.wear > worn.wear);
});

test('a batch built from the one before is the same, number by number, as one built anew', () => {
  const turned = (x) => new THREE.Matrix4().makeRotationY(x).setPosition(x, 0, 1);
  const last = [entry('b', { matrix: at(4) }), entry('c', { meshes: lamp, matrix: turned(2) }), entry('d', { wear: 1, matrix: turned(3) })];
  const kept = bench().batches;
  kept.set(entry('a'));
  kept.set(entry('b', { matrix: at(2) }));
  kept.set(last[1]);
  kept.flush();
  kept.remove('a');
  kept.set(last[0]);
  kept.set(last[2]);
  kept.flush();
  const fresh = bench().batches;
  for (const e of last) fresh.set(e);
  fresh.flush();
  const numbers = (batches) => batches.meshes().map((m) => [m.userData.kind, ...['position', 'normal', 'color', 'wear'].map((k) => [...m.geometry.getAttribute(k).array])])
    .sort((x, y) => (x[0] < y[0] ? -1 : 1));
  assert.deepEqual(numbers(kept), numbers(fresh));
  assert.equal(kept.ownerAt(kept.meshes().find((m) => m.userData.kind === 'metal'), 0), 'c');
});

test('the owner of a face comes from the sorted ranges', () => {
  const { batches } = bench();
  for (let i = 0; i < 10; i++) batches.set(entry(`c${i}`, { matrix: at(i * 2) }));
  batches.flush();
  const mesh = batches.meshes()[0];
  const faces = shapeVerts(crate) / 3;
  assert.equal(batches.ownerAt(mesh, 0), 'c0');
  assert.equal(batches.ownerAt(mesh, faces - 1), 'c0');
  assert.equal(batches.ownerAt(mesh, faces), 'c1');
  assert.equal(batches.ownerAt(mesh, 7 * faces + 3), 'c7');
  assert.equal(batches.ownerAt(mesh, 10 * faces), null);
  assert.equal(batches.ownerAt(new THREE.Mesh(), 0), null);
  // a ray finds the crate it hits
  const ray = new THREE.Raycaster(new THREE.Vector3(8, 0.5, 5), new THREE.Vector3(0, 0, -1));
  const hit = ray.intersectObject(mesh)[0];
  assert.equal(batches.ownerAt(hit.object, hit.faceIndex), 'c4');
});

test('the batches go under the container of their level and walk, and dispose takes them off', () => {
  const { batches, container } = bench();
  batches.set(entry('a', { walk: true, level: 'up' }));
  batches.flush();
  assert.equal(batches.meshes()[0].parent, container('up', true));
  batches.dispose();
  assert.equal(container('up', true).children.length, 0);
  assert.equal(batches.meshes().length, 0);
});
