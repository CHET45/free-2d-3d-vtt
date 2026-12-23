import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBuilder } from '../scene.ts';
import type { Materials } from '../core/materials.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { gridLines } from './floor.ts';
import { FLOOR, sceneOfMap } from './scene.ts';

const page = (id: string, w: number, h: number): ScenePage => ({
  id, rev: '1', map: JSON.parse(readFileSync(new URL(`../../scenes/${id}/map.json`, import.meta.url), 'utf8')) as ScenePage['map'],
  size: { w, h }, picture: { w: w * 50, h: h * 50 }, image: '/scene/picture/map.webp', meta: { title: id },
});

for (const [id, w, h] of [['example-2d', 24, 16], ['example-crypt', 24, 18]] as const) {
  test(`${id} raised: the slab lies under the whole map, the places stand on it, the first view holds it all`, () => {
    const p = page(id, w, h);
    const def = sceneOfMap(p);
    const scene = new THREE.Scene();
    const { builder, finish } = createBuilder(def, scene, {} as Materials);
    def.build(builder);
    const built = finish();
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene.getObjectByName(FLOOR) as THREE.Object3D);
    assert.deepEqual([box.min.x, box.min.z, box.max.x, box.max.y, box.max.z].map((v) => Math.round(v * 1e6) / 1e6 + 0), [0, 0, w, 0, h]);
    assert.equal(built.places.length, p.map.places.length);
    const v = def.views[0];
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 500);
    cam.position.set(...v.position);
    cam.lookAt(...v.target);
    cam.updateMatrixWorld(true);
    for (const [x, z] of [[0, 0], [w, 0], [0, h], [w, h]]) {
      const at = new THREE.Vector3(x, 0, z).project(cam);
      assert.ok(Math.abs(at.x) <= 1 && Math.abs(at.y) <= 1, `${x},${z} is out of the view`);
    }
  });
}

test('the top of the picture is the far side of the map', () => {
  const g = new THREE.BoxGeometry(2, 1, 2);
  const { position, uv, normal } = g.attributes;
  for (let i = 0; i < position.count; i++) if (normal.getY(i) > 0.5) assert.equal(uv.getY(i), position.getZ(i) < 0 ? 1 : 0);
});

test('the lines of the grid run from edge to edge, an offset one too', () => {
  const lines = gridLines({ step: 2, offset: [0.5, 0], show: true, snap: true }, 5, 4);
  const xs = new Set(lines.filter((_, i) => i % 6 === 0 && lines[i] === lines[i + 3]));
  assert.deepEqual([...xs], [0.5, 2.5, 4.5]);
  assert.equal(lines.length / 6, 3 + 3);
});
