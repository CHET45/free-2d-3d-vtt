// The wreck layer on a fake table: the pieces of a break fly on the page's server clock from the stamped moment and lie
// at rest after; a page that comes late draws them at rest at once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

const { createWreckLayer } = await import('./wreck.ts');
const { fractureBox, flightMs, seedOf } = await import('../../../shared/objects/fracture.ts');

const DOOR_BOX = { box: { c: [5, 1.1, 0], half: [0.5, 1.1, 0.025], ry: 0 }, floor: 0, colors: ['#556677'], seed: seedOf('door-hub'), from: [5, 6, 8], speed: 4 };
const WRECK = fractureBox(DOOR_BOX);

const view = (over = {}) => ({
  view: 'public', rev: 1, id: 'door-hub', body: { kind: 'piece' }, name: 'Дверь', note: '', p: [0, 0, 0], ry: 0, s: 1, solid: true, walk: false,
  aura: null, wreck: { at: 10_000, colors: WRECK.colors, pieces: WRECK.pieces }, rounds: null, by: '', since: 0, wear: 0, ...over,
});

function fakeTable(objects, t) {
  const scene = new THREE.Scene();
  const sounds = [];
  const clock = { now: () => t.now };
  const table = {
    ctx: { scene, built: { origin: new THREE.Vector3(0, 0, 0) }, shownAt: () => true, markShadows() {} },
    store: { objects: () => objects, object: (id) => objects.find((v) => v.id === id) },
    clock,
  };
  return { table, scene, sounds };
}

const meshesOf = (scene) => scene.getObjectByName('wrecks').getObjectByName('wreck-door-hub').children;

test('the pieces stand where they were cut until the moment, fly, and lie at rest after; the page asks for frames only meanwhile', () => {
  const t = { now: 9_000 };
  const sounds = [];
  const { table, scene } = fakeTable([view()], t);
  const layer = createWreckLayer(table, { sound: (s) => sounds.push(s) });
  layer.sync();
  const meshes = meshesOf(scene);
  assert.equal(meshes.length, WRECK.pieces.length);
  WRECK.pieces.forEach((p, i) => assert.deepEqual(meshes[i].position.toArray(), p.o));
  assert.equal(layer.tick(0, 0), true);
  assert.deepEqual(sounds, []);
  t.now = 10_000 + 200;
  assert.equal(layer.tick(0, 0), true);
  assert.deepEqual(sounds, ['shatter'], 'the break sounds once, at its moment');
  const longest = Math.max(...WRECK.pieces.map(flightMs));
  t.now = 10_000 + longest + 100;
  layer.tick(0, 0);
  WRECK.pieces.forEach((p, i) => {
    const m = meshes[i];
    assert.ok(m.position.distanceTo(new THREE.Vector3(...p.p)) < 1e-9);
    assert.ok(Math.abs(Math.abs(m.quaternion.dot(new THREE.Quaternion(...p.q).normalize())) - 1) < 1e-9);
  });
  assert.equal(layer.tick(0, 0), false, 'all at rest');
  assert.deepEqual(sounds, ['shatter']);
});

test('a page that comes late draws the pieces at rest at once and plays no sound', () => {
  const t = { now: 500_000 };
  const sounds = [];
  const { table, scene } = fakeTable([view()], t);
  const layer = createWreckLayer(table, { sound: (s) => sounds.push(s) });
  layer.sync();
  meshesOf(scene).forEach((m, i) => assert.ok(m.position.distanceTo(new THREE.Vector3(...WRECK.pieces[i].p)) < 1e-9));
  assert.equal(layer.tick(0, 0), false);
  assert.deepEqual(sounds, []);
});

test('the pieces are hidden and shown with the level they lie on', () => {
  const t = { now: 100_000 };
  const { table, scene } = fakeTable([view()], t);
  let up = true;
  table.ctx.shownAt = () => up;
  const layer = createWreckLayer(table, {});
  layer.sync();
  assert.ok(meshesOf(scene).every((m) => m.visible));
  up = false;
  layer.refreshVisibility();
  assert.ok(meshesOf(scene).every((m) => !m.visible));
  up = true;
  layer.refreshVisibility();
  assert.ok(meshesOf(scene).every((m) => m.visible));
});

test('pick and near answer the resting pieces; a mended object takes its pieces away', () => {
  const t = { now: 500_000 };
  const objects = [view()];
  const { table, scene } = fakeTable(objects, t);
  const layer = createWreckLayer(table, {});
  layer.sync();
  const [p] = WRECK.pieces;
  const ray = new THREE.Ray(new THREE.Vector3(p.p[0], 5, p.p[2]), new THREE.Vector3(0, -1, 0));
  assert.equal(layer.pick(ray), 'door-hub');
  const all = layer.near(new THREE.Box3(new THREE.Vector3(-50, -1, -50), new THREE.Vector3(50, 5, 50)), { hidden: false });
  assert.equal(all.length, WRECK.pieces.length);
  objects[0] = view({ wreck: null });
  layer.sync();
  assert.equal(scene.getObjectByName('wreck-door-hub'), undefined);
  layer.dispose();
  assert.equal(scene.getObjectByName('wrecks'), undefined);
});

test('a wreck drawn again with new rests keeps the geometry of its pieces; the pieces of glass are see-through, of steel metal', () => {
  const t = { now: 500_000 };
  const objects = [view({ note: 'Стальная дверь' })];
  const { table, scene } = fakeTable(objects, t);
  const layer = createWreckLayer(table, {});
  layer.sync();
  const before = meshesOf(scene).map((m) => m.geometry);
  assert.ok(meshesOf(scene).every((m) => m.material.metalness > 0.5 && !m.material.transparent));
  const moved = WRECK.pieces.map((p, i) => (i === 0 ? { ...p, p: [p.p[0] + 0.5, p.p[1], p.p[2]] } : p));
  objects[0] = view({ note: 'Стальная дверь', wreck: { at: 10_000, colors: WRECK.colors, pieces: moved } });
  layer.sync();
  const after = meshesOf(scene);
  assert.deepEqual(after.map((m) => m.geometry), before, 'the same geometries');
  assert.ok(after[0].position.distanceTo(new THREE.Vector3(...moved[0].p)) < 1e-9);
  objects[0] = view({ name: 'Стеклянная перегородка' });
  layer.sync();
  assert.ok(meshesOf(scene).every((m) => m.material.transparent && !m.castShadow));
  layer.dispose();
});
