// The scene made of a level, built in Node: the model stands at the world's zero, the roof comes off, the doors open.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import type { Materials } from '../core/materials.ts';
import { entranceOf, standables } from '../app/picking.ts';
import { loadAssets } from '../scene-assets.ts';
import { partOfFace } from '../core/kit.ts';
import { drain } from '../core/steps.ts';
import { buildSteps, createBuilder } from '../scene.ts';
import { playersLevel, tippedBox } from '../../shared/level.ts';
import type { LevelPage, LevelSetup } from '../../shared/level.ts';
import { readLevelFile } from '../../shared/level-file.ts';
import { HOUSE, levelGlb, scaled, TWO_STOREYS } from '../../shared/level-testkit.ts';
import type { Block } from '../../shared/level-testkit.ts';
import { sightParts } from '../sight.ts';
import { sceneOfLevel } from './scene.ts';

/** The page of a file as the server would answer it (server/level.ts), and the scene it builds. */
async function built(data: Uint8Array, change: Partial<LevelSetup> = {}) {
  const read = readLevelFile(data);
  assert.ok(read.ok, read.ok ? '' : read.msg);
  const { parts, ...setup } = read.value;
  const level = { ...playersLevel({ v: 1, file: '', turn: 0, ...setup }), ...change };
  const page: LevelPage = { id: 'house', rev: '1', url: '/scene/file/x.glb', meta: { title: 'Дом' }, level };
  const def = sceneOfLevel(page);
  const file = new Uint8Array(Buffer.concat(parts)).buffer;
  const assets = await loadAssets(def.assets ?? {}, { read: async () => file, pictures: false });
  const root = new THREE.Scene();
  const { builder, finish } = createBuilder(def, root, {} as Materials, { assets });
  drain(buildSteps(def, builder));
  const scene = finish();
  root.updateMatrixWorld(true);
  const things = [...scene.pieces.values()].flatMap((p) => p.def ?? []);
  return { def, scene, things, sight: sightParts(root, scene) };
}
const round = (v: THREE.Vector3): number[] => v.toArray().map((x) => Math.round(x * 100) / 100 + 0);
const boxOf = (o: THREE.Object3D): number[][] => {
  const b = new THREE.Box3().setFromObject(o, true);
  return [round(b.min), round(b.max)];
};
const triangles = (o: THREE.Object3D): number => {
  let n = 0;
  o.traverse((x) => { if (x instanceof THREE.Mesh) n += (x.geometry.index?.count ?? x.geometry.attributes.position.count) / 3; });
  return n;
};
/** What closed surfaces hold, cubic metres; without what hides nothing, the second copy of the last steps. */
const volume = (o: THREE.Object3D): number => {
  let sum = 0;
  o.traverse((x) => {
    if (!(x instanceof THREE.Mesh)) return;
    const p = (x.geometry as THREE.BufferGeometry).toNonIndexed().attributes.position;
    const [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3());
    for (let i = 0; i < p.count; i += 3) {
      if (partOfFace(x, i / 3)?.sight === false) continue;
      for (const [k, v] of [a, b, c].entries()) v.fromBufferAttribute(p, i + k).applyMatrix4(x.matrixWorld);
      sum += a.dot(b.cross(c)) / 6;
    }
  });
  return sum;
};

test('a house: the floor at zero height, the roof apart, the door an object the players open', async () => {
  const { def, scene, things } = await built(levelGlb(HOUSE));
  assert.deepEqual(def.bounds, { min: [0, -0.5, 0], max: def.bounds!.max });
  assert.deepEqual(boxOf(scene.roof), [[0, 3.2, 0], [12.4, 3.4, 6.4]], 'the roof begins where the walls end');
  assert.deepEqual(boxOf(scene.levels[0].group), [[0, 0, 0], [12.4, 3.2, 6.4]], 'the walls keep their tops');
  assert.equal(triangles(scene.roof) + triangles(scene.levels[0].group), 12 * 10, 'nothing is lost, nothing comes twice');
  const door = things.find((o) => o.id === 'door-1');
  assert.ok(door?.door);
  assert.equal(door.name, 'Дверь');
  assert.deepEqual(door.door.hinge.map((x) => Math.round(x * 100) / 100), [6.2, 2.7]);
  assert.deepEqual(door.traits?.control, { who: 'party', may: ['operate'] });
});

test('the first view and the view from above hold the whole level, both storeys and the roof', async () => {
  const { def } = await built(levelGlb(TWO_STOREYS));
  const [w, h, d] = def.bounds!.max;
  for (const v of def.views) {
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 500);
    cam.position.set(...v.position);
    cam.lookAt(...v.target);
    cam.updateMatrixWorld(true);
    for (const x of [0, w]) for (const y of [0, h - 1]) for (const z of [0, d]) {
      const at = new THREE.Vector3(x, y, z).project(cam);
      assert.ok(Math.abs(at.x) <= 1 && Math.abs(at.y) <= 1, `${v.id}: ${x},${y},${z} is out of the view`);
    }
  }
});

test('figurines enter on the floor of a room, however much stands in it', async () => {
  const chests: Block[] = [[[1, 0, 0.5], [5, 0.8, 2]], [[7, 0, 0.5], [11, 0.8, 2]], [[1, 0, 4], [5, 0.8, 5.5]]];
  for (const pieces of [HOUSE, [...HOUSE, { name: 'Chests', blocks: chests }]]) {
    const { scene } = await built(levelGlb(pieces));
    const at = entranceOf(scene, standables(scene), new THREE.Vector3());
    assert.equal(Math.round(at.y * 100) / 100, 0.2, `${at.toArray()}`);
    assert.ok(Math.abs(at.x - 6.2) > 0.2, 'not in the wall between the rooms');
  }
});

test('what the GM set goes before what is found', async () => {
  const { def, scene, things } = await built(levelGlb(HOUSE), {
    cut: null, entry: [1, 0, 1], light: 'night', turn: 90,
    doors: [{ id: 'cellar', node: 'n3', name: 'Погреб', hinge: [6, 2.5], angle: -90, free: false }],
  });
  assert.equal(def.lighting, 'night');
  assert.equal(triangles(scene.roof), 0);
  assert.deepEqual(boxOf(scene.levels[0].group), [[0, 0, 0], [6.4, 3.4, 12.4]], 'the roof is said to be none');
  const door = things.find((o) => o.id === 'cellar');
  assert.equal(door?.name, 'Погреб');
  assert.equal(door?.traits?.control, undefined, 'the GM alone opens it');
  // a quarter turn takes x to -z: the hinge 6.2 along and 2.7 deep
  assert.deepEqual(door?.door?.hinge.map((x) => Math.round(x * 100) / 100), [2.7, 6.2]);
  assert.deepEqual([scene.home!.x, scene.home!.z].map((x) => Math.round(x * 100) / 100), [1.2, 11.2]);
  const cut = await built(levelGlb(HOUSE), { cut: 2.1 });
  assert.equal(boxOf(cut.scene.roof)[0][1], 2.3, 'the cut is said in the units of the file');
});

test('centimetres, a mirror and z up come out as the same house', async () => {
  const want = await built(levelGlb(HOUSE));
  const cm = await built(levelGlb(scaled(HOUSE, 100)));
  assert.deepEqual(boxOf(cm.scene.levels[0].group), boxOf(want.scene.levels[0].group));
  assert.deepEqual(boxOf(cm.scene.roof), boxOf(want.scene.roof));
  const mirrored = await built(levelGlb(HOUSE, { root: { scale: [-1, 1, 1] } }));
  assert.deepEqual(boxOf(mirrored.scene.levels[0].group), boxOf(want.scene.levels[0].group));
  assert.deepEqual(boxOf(mirrored.scene.roof), boxOf(want.scene.roof), 'a mirrored roof is found, and faces outward');
});

test('a house a program laid on its side stands up whole, its door and its roof with it', async () => {
  const lying = HOUSE.map(({ at = [0, 0, 0], ...p }) => ({
    ...p, blocks: p.blocks.map(([a, b]) => [[a[0], -b[2] - at[2], a[1]], [b[0], -a[2] - at[2], b[1]]].map(([x, y, z]) => [x + at[0], y, z + at[1]]) as Block),
  }));
  const want = await built(levelGlb(HOUSE));
  const file = readLevelFile(levelGlb(lying));
  assert.ok(file.ok);
  for (const cut of [undefined, null]) {
    const up = await built(levelGlb(lying), {
      tip: 1, box: tippedBox(file.value.box, 1), doors: [{ id: 'door-1', node: 'n3', hinge: [6, 2.5], angle: 90, free: true }], ...(cut === null ? { cut } : {}),
    });
    const level = new THREE.Group().add(...[up.scene.levels[0].group, up.scene.roof].map((o) => o.clone()));
    assert.deepEqual(boxOf(level), [[0, 0, 0], [12.4, 3.4, 6.4]], 'and the door is not left lying');
    if (cut === undefined) assert.deepEqual(boxOf(up.scene.roof), boxOf(want.scene.roof));
  }
});

test('a file of one door, and one of nothing under the cut, are scenes too', async () => {
  const door = await built(levelGlb([HOUSE[3]]));
  assert.equal(door.things.length, 1);
  const slab = await built(levelGlb([{ name: 'Slab', blocks: [[[0, 0, 0], [10, 0.2, 10]]] }]), { cut: -1 });
  assert.ok(triangles(slab.scene.roof) > 0);
});

test('the storeys the GM named are levels: the floor of each with what stands on it, its ceiling with the next, the roof apart', async () => {
  const floors = [{ id: 'hall', y: 0, name: 'Зал' }, { id: 'loft', y: 3.2 }];
  const { def, scene, things, sight } = await built(levelGlb(TWO_STOREYS), { floors });
  // what hides the view is known by the part of the file it came from, the pieces of one cut too (engine/sight.ts names the heavy ones)
  assert.ok(sight.length > 0 && sight.every((p) => /^n\d+$/.test(p.name)), sight.map((p) => p.name).join());
  assert.equal(def.storeys, true);
  assert.deepEqual(def.levels?.map((l) => [l.id, l.name, Math.round(l.y * 100) / 100]), [['hall', 'Зал', 0.2], ['loft', 'Этаж 2', 3.4]]);
  const [hall, loft] = scene.levels.map((l) => boxOf(l.group));
  assert.deepEqual(hall, [[0, 0, 0], [12.4, 3.4, 6.4]], 'the last step is drawn with the storey it is climbed from too');
  assert.deepEqual(loft, [[0, 3.2, 0], [12.4, 6.4, 6.4]], 'and the ceiling of the hall is the underside of that floor');
  assert.deepEqual(boxOf(scene.roof), [[0, 6.4, 0], [12.4, 6.6, 6.4]]);
  const size = TWO_STOREYS.flatMap((p) => p.blocks).reduce((n, [a, b]) => n + (b[0] - a[0]) * (b[1] - a[1]) * (b[2] - a[2]), 0);
  const got = [...scene.levels.map((l) => l.group), scene.roof].reduce((n, o) => n + volume(o), 0);
  assert.ok(Math.abs(got - size) < 0.01, `nothing is lost, nothing hides twice, nothing is left open: ${got} of ${size} m³`);
  assert.deepEqual(things.filter((o) => o.door).map((o) => o.level), ['hall', 'loft'], 'a door goes with the storey it stands on');
  assert.equal(Math.round(entranceOf(scene, standables(scene), new THREE.Vector3()).y * 10) / 10, 0.2);
});

test('a place stands on the storey of its spot, a little over the floor, the GM’s own for him alone', async () => {
  const floors = [{ id: 'hall', y: 0 }, { id: 'loft', y: 3.2 }];
  const places = [{ id: 'cache', name: 'Тайник', note: 'Пусто.', at: [2, 0, 2] as Vec3 }, { id: 'chest', name: 'Сундук', at: [2, 3.2, 2] as Vec3, gm: true as const }];
  const { scene } = await built(levelGlb(TWO_STOREYS), { floors, places });
  assert.deepEqual(scene.places.map((p) => [p.id, p.note, p.level, p.gm, p.target.toArray().map((x) => Math.round(x * 100) / 100)]), [
    ['cache', 'Пусто.', 'hall', false, [2.2, 0.5, 2.2]], ['chest', '', 'loft', true, [2.2, 3.7, 2.2]],
  ]);
});

test('the stairs are whole on the storey they go up from: every step to the floor above, and nothing else of that floor', async () => {
  // the steps of a flight that is one with its landing, and one whose upper steps lie in the thickness of the floor
  const steep: Block[] = Array.from({ length: 9 }, (_, i) => [[8 + i * 0.4, 0, 4.6], [8.4 + i * 0.4, 0.35 * (i + 1), 5.8]]);
  for (const stairs of [TWO_STOREYS[3].blocks, steep]) {
    const { scene } = await built(levelGlb(TWO_STOREYS.map((p) => (p.name === 'Stairs' ? { ...p, blocks: stairs } : p))), { floors: [{ id: 'hall', y: 0 }, { id: 'loft', y: 3.2 }] });
    const hall = scene.levels[0].group;
    const top = (x: number, z: number): number => {
      const hit = new THREE.Raycaster(new THREE.Vector3(x, 9, z), new THREE.Vector3(0, -1, 0)).intersectObject(hall, true)[0];
      return Math.round((hit?.point.y ?? -1) * 100) / 100;
    };
    assert.deepEqual(stairs.map(([[x0], [x1]]) => top((x0 + x1) / 2 + 0.2, 5.4)), stairs.map(([, [, y]]) => Math.round((y + 0.2) * 100) / 100));
    // where the floor above lies there is the floor of the hall
    for (const [x, z] of [[4, 3], [10, 4], [7.5, 5.4], [11, 6.3]]) assert.ok(top(x, z) <= 3.2, `${x}, ${z}: ${top(x, z)}`);
  }
});

test('storeys and no roof; a roof said to begin under a floor takes that storey', async () => {
  const floors = [{ id: 'hall', y: 0 }, { id: 'loft', y: 3.2 }];
  const open = await built(levelGlb(TWO_STOREYS), { floors, cut: null });
  assert.equal(triangles(open.scene.roof), 0);
  assert.equal(boxOf(open.scene.levels[1].group)[1][1], 6.6);
  const low = await built(levelGlb(TWO_STOREYS), { floors, cut: 2.5 });
  assert.equal(boxOf(low.scene.roof)[1][1], 6.6);
  assert.ok(triangles(low.scene.levels[1].group) <= 12, 'its door alone');
});
