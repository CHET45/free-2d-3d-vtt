// engine/scene-parts.test.mjs
// The scene side of map parts: `b.part` tags what a part is, `b.animate` gives a loop its place, and the build splits
// the level kits' static by part, so the engine's own batch hides with the parts too.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBuilder } from './scene.ts';
import { createScenePieces } from './scene-pieces.ts';
import { mapParts, PART_KEY } from './parts.ts';

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

const wood = new THREE.MeshStandardMaterial({ name: 'wood' });
const stone = new THREE.MeshStandardMaterial({ name: 'stone' });

function builder(extra = {}) {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {}, origin: [100, 0, 0], ...extra };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  return { b, finish, scene };
}

/** A part group the scene merged itself: a 10 × 4 × 10 m zone at local x 0..10, z 0..10. */
function zone(b, id) {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 10), stone);
  floor.position.set(5, 2, 5);
  g.add(floor);
  g.userData = { part: id, level: 'ground' };
  b.level().add(g);
  return g;
}

test('b.part tags objects with their part and keeps a part\'s own distance; a bad id or distance throws', () => {
  const { b, finish } = builder();
  const a = new THREE.Group();
  const c = new THREE.Group();
  b.part('hall', [a, c], { far: 40 });
  b.part('yard', a.clone());
  assert.equal(a.userData[PART_KEY], 'hall');
  assert.equal(c.userData[PART_KEY], 'hall');
  assert.throws(() => b.part('Зал', new THREE.Group()), /part id/);
  assert.throws(() => b.part('hall', new THREE.Group(), { far: 0 }), /far/);
  const built = finish();
  assert.deepEqual([...built.partFar], [['hall', 40]]);
});

test('b.animate keeps a loop\'s place: its part, its point, its distance and its light version', () => {
  const { b, finish } = builder();
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(), wood);
  const lite = () => {};
  const fn = () => {};
  b.animate(fn);
  b.animate(fn, { part: 'hall', at: lamp, far: 12, lite, shadows: true });
  b.animate(fn, { at: [1, 2, 3] });
  b.animate(fn, { at: b.toWorld(1, 2, 3) });
  assert.throws(() => b.animate(fn, { far: -1 }), /far/);
  assert.throws(() => b.animate(fn, { part: 'Зал' }), /part id/);
  const built = finish();
  assert.equal(built.tickers.length, 4, 'the loops as before');
  assert.equal(built.loops.length, 4);
  assert.deepEqual(built.loops[0], { run: fn, lite: undefined, shadows: false, part: null, at: null, far: null });
  assert.deepEqual(built.loops[1], { run: fn, lite, shadows: true, part: 'hall', at: lamp, far: 12 });
  assert.deepEqual(built.loops[2].at, [1, 2, 3]);
  assert.deepEqual(built.loops[3].at, b.toWorld(1, 2, 3).toArray());
});

test('the build moves the level kit\'s geometry inside a part into a batch of that part; a piece moves whole or not at all', () => {
  const { b, finish, scene } = builder();
  zone(b, 'hall');
  const k = b.kit();
  k.block(1, 1, 1, wood, 2, 0, 2); // inside the hall
  k.block(1, 1, 1, wood, 30, 0, 2); // outside every part
  b.object({ id: 'chest', name: 'Сундук' }, (ok) => {
    ok.block(1, 1, 1, wood, 4, 0, 4);
    ok.block(0.5, 0.5, 0.5, stone, 4, 1, 4);
  });
  b.object({ id: 'bench', name: 'Скамья' }, (ok) => {
    ok.block(1, 1, 1, wood, 8, 0, 8);
    ok.block(1, 1, 1, wood, 12, 0, 8); // past the hall's edge
  });
  const before = mapParts(scene);
  const built = finish();
  const level = built.levels[0].group;
  const moved = level.getObjectByName('level-ground-static-hall');
  assert.ok(moved, 'a batch of the hall');
  assert.deepEqual(moved.userData, { part: 'hall', level: 'ground' });
  const stat = level.getObjectByName('level-ground-static');
  const tagsOf = (g) => {
    const tags = [];
    for (const batch of built.batches) for (const p of batch.parts) if (p.mesh.parent === g) tags.push(p.tag);
    return tags.sort();
  };
  assert.deepEqual(tagsOf(moved), ['chest', 'chest', null]);
  assert.deepEqual(tagsOf(stat), ['bench', 'bench', null]);
  assert.deepEqual(mapParts(scene), before, 'the boxes of the parts do not change');
  // the pieces are still found and their parts kept in call order
  const pieces = createScenePieces(built);
  assert.ok(pieces.get('chest'));
  assert.ok(pieces.get('bench'));
});

test('a scene without parts builds its level static as before', () => {
  const { b, finish } = builder();
  b.kit().block(1, 1, 1, wood, 2, 0, 2);
  const built = finish();
  const names = built.levels[0].group.children.map((c) => c.name);
  assert.deepEqual(names, ['level-ground-static']);
});

test('a builder made with parts off keeps the level static whole (the page\'s ?debug&parts=off)', () => {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {} };
  const { builder: b, finish } = createBuilder(def, scene, materials(), { parts: false });
  zone(b, 'hall');
  b.kit().block(1, 1, 1, wood, 2, 0, 2);
  const built = finish();
  assert.equal(built.levels[0].group.getObjectByName('level-ground-static-hall'), undefined);
});
