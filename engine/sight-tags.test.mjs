// What blocks sight in a build: every kit blocks by default and opts out with `sighted(…, false)`, room() and stairs()
// block unless told `sight: false`,
// `b.sight` takes whole meshes, a scene's own StaticBatch counts once it is in the scene; things of `b.object` and
// the picking proxies never count.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { Kit, StaticBatch, batchParts } from './core/kit.ts';
import { room } from './room.ts';
import { createBuilder } from './scene.ts';
import { createScenePieces } from './scene-pieces.ts';
import { sceneSight, sightParts } from './sight.ts';
import { stairs } from './stairs.ts';
import { decodeSight, sightBuildOf } from '../shared/sight/file.ts';

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

function builder(extra = {}) {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {}, ...extra };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  return { b, finish, scene };
}

const allParts = (built) => built.batches.flatMap((x) => x.parts);

test('a kit blocks by default; sighted(…, false) lets the view through the calls inside and sets the flag back after', () => {
  const k = new Kit(new StaticBatch());
  assert.equal(k.sight, true);
  k.box(1, 1, 1, new THREE.MeshBasicMaterial(), 0, 0, 0);
  k.sighted(() => k.box(1, 1, 1, new THREE.MeshBasicMaterial(), 2, 0, 0), false);
  assert.equal(k.sight, true);
  k.sight = false;
  k.sighted(() => k.box(1, 1, 1, new THREE.MeshBasicMaterial(), 4, 0, 0));
  assert.equal(k.sight, false);
  k.batch.build('t');
  assert.deepEqual(k.batch.parts.map((p) => p.sight), [true, false, true]);
  assert.equal(batchParts(k.batch.parts[0].mesh)?.length, 1);
});

test('room() builds its walls, frames, floor and ceiling blocking; `sight: false` opts out; the kit gets its flag back', () => {
  const { b, finish } = builder();
  const low = b.kit();
  // a scene that switched its kit off: room() blocks anyway and leaves the kit off after it
  low.sight = false;
  room(b, {
    id: 'a', outline: [[0, 0], [4, 0], [4, 3], [0, 3]], height: 3, outer: b.m.siding, floor: b.m.floor, ceiling: b.m.plaster,
    openings: [{ wall: 0, at: 2, width: 1, height: 2 }],
  });
  room(b, { id: 'b', outline: [[10, 0], [12, 0], [12, 2], [10, 2]], height: 2, outer: b.m.siding, floor: b.m.floor, sight: false });
  low.box(1, 1, 1, b.m.stone, 0, 5, 0);
  const built = finish();
  const parts = allParts(built);
  const of = (prefix) => parts.filter((p) => p.tag?.startsWith(prefix));
  assert.ok(of('a-').length > 10 && of('a-').every((p) => p.sight));
  assert.ok(of('a-wall-0#f').length > 0 && of('a-wall-0#f').every((p) => p.sight));
  assert.ok(of('b-').length > 0 && of('b-').every((p) => !p.sight));
  assert.equal(parts.find((p) => p.tag === null).sight, false, 'the kit call after the rooms');
  // the ceiling went into the roof, blocking
  let roofParts = [];
  built.roof.traverse((o) => (roofParts = roofParts.concat(batchParts(o) ?? [])));
  assert.equal(roofParts.length, 1);
  assert.equal(roofParts[0].sight, true);
});

test('stairs() builds solid steps that block; the parts of b.object never count, even with sight on', () => {
  const { b, finish, scene } = builder();
  stairs(b, { from: [0, 4], to: [0, 0], width: 1, y1: 2, steps: 8, material: b.m.darkWood });
  b.object({ id: 'crate', name: 'Ящик' }, (k) => k.sighted(() => k.box(1, 1, 1, b.m.lightWood, 3, 0.5, 3)));
  const built = finish();
  const steps = allParts(built).filter((p) => p.tag === null);
  assert.equal(steps.length, 8);
  assert.ok(steps.every((p) => p.sight));
  const found = sightParts(scene, built);
  assert.equal(found.length, 8);
  assert.ok(found.every((p) => p.tag === null));
  // the steps climb from z 4 to z 0, the last one 2 m high
  const top = Math.max(...found.map((p) => Math.max(...p.tris.filter((_, i) => i % 3 === 1))));
  assert.ok(Math.abs(top - 2) < 1e-9);
});

test('b.sight takes whole meshes in world metres; a scene\'s own StaticBatch counts its blocking parts; picking never', () => {
  const { b, finish, scene } = builder({ origin: [10, 0, 0] });
  const plain = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), b.m.stone);
  plain.position.set(0, 1, 0);
  const group = new THREE.Group();
  group.add(plain);
  b.level().add(group);
  b.sight(group);
  const own = new StaticBatch();
  const k = new Kit(own);
  k.sighted(() => k.box(1, 1, 1, b.m.stone, 5, 0.5, 5), false);
  k.box(1, 1, 1, b.m.stone, 7, 0.5, 5);
  b.level().add(own.build('own'));
  b.place({ id: 'p', name: 'P', note: '', at: [0, 0, 0] });
  b.sight(b.level());
  const built = finish();
  // b.sight on the whole level would take everything in it; here the level is marked, so undo that to test parts
  delete b.level().userData.sight;
  const found = sightParts(scene, built);
  assert.equal(found.length, 2);
  const xs = found.map((p) => Math.min(...p.tris.filter((_, i) => i % 3 === 0)));
  assert.deepEqual(xs.sort((a, c) => a - c), [9, 16.5]);
  // and the geometry of the whole build is closed
  const sight = sceneSight(scene, built, createScenePieces(built));
  assert.equal(sight.report.closed, 2);
  assert.match(sight.hash, /^[0-9a-f]{16}$/);
});

test('the frames of things carry their states and the `sight` mark of a big prop; their triangles stay out', () => {
  const { b, finish, scene } = builder({ origin: [-2, 0, 0] });
  b.object({ id: 'door-a', name: 'Дверь', door: { hinge: [0, 1] } }, (k) => k.span(0, 0, 0.95, 1, 2.2, 1.05, b.m.darkWood));
  b.object({ id: 'shelf', name: 'Стеллаж', sight: true }, (k) => k.span(3, 0, 0, 5, 2.5, 0.6, b.m.steel));
  b.object({ id: 'stool', name: 'Табурет' }, (k) => k.cyl(0.2, 0.2, 0.5, b.m.lightWood, 7, 0, 0));
  const built = finish();
  const sight = sceneSight(scene, built, createScenePieces(built));
  assert.equal(sight.geometry.mesh.indices.length, 0);
  const byKey = new Map(sight.geometry.frames.map((f) => [f.key, f]));
  assert.equal(byKey.get('door-a').mech.kind, 'door');
  assert.equal(byKey.get('door-a').prop, undefined);
  assert.equal(byKey.get('shelf').prop, true);
  assert.equal(byKey.get('shelf').mech, undefined);
  assert.deepEqual(byKey.get('shelf').origin, [2, 0, 0.3]);
  assert.deepEqual(byKey.get('shelf').max, [1, 2.5, 0.3]);
  assert.equal(byKey.get('stool').prop, undefined);
});

test('a scene that says nothing about sight blocks with every kit: a level, the roof, the scenery; an object still does not', () => {
  const { b, finish, scene } = builder();
  b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0);
  b.roof.box(1, 0.2, 1, b.m.roof, 0, 3, 0);
  b.scenery.box(2, 0.1, 2, b.m.grass, 5, 0, 5);
  b.object({ id: 'crate', name: 'Ящик' }, (k) => k.box(1, 1, 1, b.m.lightWood, 3, 0.5, 3));
  const built = finish();
  const found = sightParts(scene, built);
  assert.equal(found.length, 3);
  const sight = sceneSight(scene, built, createScenePieces(built));
  assert.ok(sight.geometry.mesh.indices.length > 0);
  assert.deepEqual(sight.unframed, []);
});

test('the map parts are the world boxes of the scene\'s `part-<id>` groups, one per id across levels, sorted; the build is stamped and the hash ignores it', () => {
  const { b, finish, scene } = builder();
  const group = (part, level, x, y) => {
    const g = new THREE.Group();
    g.name = `part-${part}`;
    g.userData = { part, level };
    const m = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 2), b.m.stone);
    m.position.set(x, y, 0);
    g.add(m);
    b.level().add(g);
  };
  group('pit', 'pit', 10, -5);
  group('hub', 'floor', 0, 0.5);
  group('hub', 'gallery', 1, 4.5);
  b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0);
  const built = finish();
  const sight = sceneSight(scene, built, createScenePieces(built), '00112233445566aa');
  assert.deepEqual(sight.geometry.parts, [
    { id: 'hub', min: [-1, 0, -1], max: [2, 5, 1] },
    { id: 'pit', min: [9, -5.5, -1], max: [11, -4.5, 1] },
  ]);
  assert.deepEqual(decodeSight(sight.bytes).parts, sight.geometry.parts);
  assert.equal(sightBuildOf(sight.bytes), '00112233445566aa');
  assert.equal(sceneSight(scene, built, createScenePieces(built)).hash, sight.hash, 'the same geometry from another build keeps its hash');
  // a scene without part groups declares none
  const bare = builder();
  bare.b.kit().box(1, 1, 1, bare.b.m.stone, 0, 0.5, 0);
  const plain = bare.finish();
  assert.deepEqual(sceneSight(bare.scene, plain, createScenePieces(plain)).geometry.parts, []);
});

test('b.lamp says where the scene burns: in world metres, with the piece it is built in; a night scene says so too', () => {
  const { b, finish, scene } = builder({ origin: [-5, 0, 1], lighting: 'night' });
  b.kit().box(4, 1, 4, b.m.stone, 0, 0.5, 0);
  b.lamp(1, 0.7, 2, 8);
  b.object({ id: 'table', name: 'Стол' }, (k) => {
    k.box(1, 1, 1, b.m.lightWood, 3, 0.5, 3);
    b.lamp(3, 1.1, 3, 2.5);
  });
  b.lamp(0, 1, 0, 1);
  assert.throws(() => b.lamp(0, 1, 0, 0), /distance above 0/);
  const built = finish();
  const { geometry, bytes } = sceneSight(scene, built, createScenePieces(built));
  assert.deepEqual(geometry.lamps, [{ at: [-4, 0.7, 3], r: 8 }, { at: [-2, 1.1, 4], r: 2.5, key: 'table' }, { at: [-5, 1, 1], r: 1 }]);
  assert.equal(geometry.night, true);
  assert.deepEqual(decodeSight(bytes).lamps, geometry.lamps);
  const day = builder({ lighting: 'day' });
  day.b.kit().box(4, 1, 4, day.b.m.stone, 0, 0.5, 0);
  const plain = day.finish();
  const none = sceneSight(day.scene, plain, createScenePieces(plain)).geometry;
  assert.equal('lamps' in none || 'night' in none, false);
});
