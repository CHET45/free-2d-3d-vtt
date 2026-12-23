// engine/scenery-cells.test.mjs
// The scenery's static in cells of the ground: the same sight bytes, pieces kept whole, the far cells hidden from the
// camera alone at the lowest detail.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBuilder } from './scene.ts';
import { createScenePieces } from './scene-pieces.ts';
import { sceneSight, sightParts } from './sight.ts';
import { PART_HIDDEN_LAYER } from './parts.ts';
import { CELL_M, CELLS_KEY, CELLS_MIN_TRIANGLES, cellOf, createSceneryCells, groundDistance } from './scenery-cells.ts';

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

const bark = new THREE.MeshStandardMaterial({ name: 'bark' });
const leaves = [0, 1, 2].map((i) => new THREE.MeshStandardMaterial({ name: `leaf${i}` }));

/** A wood of `n` trees over ±150 m, a tagged rock across a cell line and a plain mesh in the scenery group. */
function wood({ cells, n = 560 }) {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {} };
  const { builder: b, finish } = createBuilder(def, scene, materials(), { cells });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300).rotateX(-Math.PI / 2), b.m.grass);
  b.sceneryGroup.add(ground);
  const k = b.scenery;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const clump = new THREE.IcosahedronGeometry(1.5, 1);
  // the trees block sight here, so the sight geometry has the scenery's parts to order
  k.sighted(() => {
    for (let i = 0; i < n; i++) {
      const x = -150 + rnd() * 300;
      const z = -150 + rnd() * 300;
      k.cyl(0.2, 0.3, 4, bark, x, 0, z, 6);
      k.add(clump, leaves[i % 3], x, 4.5, z, rnd() * 6);
    }
  }, true);
  // a piece of the scenery that straddles the line between two cells
  const before = k.tag;
  k.tag = 'rock';
  k.block(4, 2, 4, bark, CELL_M - 1, 0, 3);
  k.block(4, 2, 4, leaves[0], CELL_M + 1, 0, 3);
  k.tag = before;
  const built = finish();
  scene.updateMatrixWorld(true);
  return { built, scene, pieces: createScenePieces(built) };
}

const meshesOf = (o) => {
  const out = [];
  o.traverse((c) => c.isMesh && out.push(c));
  return out;
};

test('a page that draws the scenery in cells gives the same sight bytes as the tools that keep it whole', () => {
  const whole = wood({ cells: false });
  const cut = wood({ cells: true });
  assert.equal(whole.built.sceneryCells, null);
  assert.ok(cut.built.sceneryCells, 'the page built cells');
  const a = sceneSight(whole.scene, whole.built, whole.pieces);
  const b = sceneSight(cut.scene, cut.built, cut.pieces);
  assert.ok(a.report.parts > 1000, `${a.report.parts} parts`);
  assert.equal(b.hash, a.hash);
  assert.deepEqual(b.bytes, a.bytes);
  const pa = sightParts(whole.scene, whole.built);
  const pb = sightParts(cut.scene, cut.built);
  assert.deepEqual(pb.map((p) => p.tag), pa.map((p) => p.tag));
  assert.ok(pb.every((p, i) => p.tris.length === pa[i].tris.length && p.tris.every((v, j) => v === pa[i].tris[j])), 'the same triangles in the same order');
});

test('the cells split the wood by the ground grid; a piece stays whole in one cell; the batch parts cover everything once', () => {
  const whole = wood({ cells: false });
  const cut = wood({ cells: true });
  const group = cut.built.sceneryCells;
  assert.equal(group.userData[CELLS_KEY], true);
  assert.ok(group.children.length >= 49, `${group.children.length} cells`);
  for (const cell of group.children) {
    const box = new THREE.Box3().setFromObject(cell);
    // every part in a cell has its centre in it; the box reaches at most a tree's half width past the cell
    const [, cx, cz] = /@(-?\d+),(-?\d+)$/.exec(cell.name).map(Number);
    assert.ok(box.min.x >= cx * CELL_M - 3 && box.max.x <= (cx + 1) * CELL_M + 3, `${cell.name} ${box.min.x} ${box.max.x}`);
    assert.ok(box.min.z >= cz * CELL_M - 3 && box.max.z <= (cz + 1) * CELL_M + 3, `${cell.name} z ${box.min.z} ${box.max.z}`);
  }
  const all = (b) => b.batches.filter((x) => x.level === null).flatMap((x) => x.parts);
  assert.equal(all(cut.built).length, all(whole.built).length);
  const rock = all(cut.built).filter((p) => p.tag === 'rock');
  assert.equal(rock.length, 2);
  assert.equal(new Set(rock.map((p) => p.mesh.parent)).size, 1, 'one cell holds the whole rock');
  const tris = (o) => meshesOf(o).reduce((s, m) => s + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0);
  assert.equal(tris(cut.built.scenery), tris(whole.built.scenery));
  assert.ok(meshesOf(cut.built.scenery).includes(cut.built.scenery.children[0]), 'the scene\'s own meshes stay');
});

test('a small scenery stays one batch', () => {
  const small = wood({ cells: true, n: 20 });
  assert.ok(20 * 100 < CELLS_MIN_TRIANGLES);
  assert.equal(small.built.sceneryCells, null);
  assert.ok(small.built.scenery.children.some((c) => c.name === 'scenery-static'));
});

test('cellOf: by the centre of the footprint; groundDistance: 0 inside, metres on the ground outside', () => {
  const box = (x0, z0, x1, z1) => new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x1, 50, z1));
  assert.equal(cellOf(box(1, 1, 3, 3)), '0,0');
  assert.equal(cellOf(box(-3, 41, -1, 43)), '-1,1');
  assert.equal(cellOf(box(30, 0, 60, 2)), '1,0');
  assert.equal(groundDistance(box(0, 0, 10, 10), 5, 5), 0);
  assert.equal(groundDistance(box(0, 0, 10, 10), 13, 14), 5);
});

test('far cells hide from the camera alone and come back; no reach shows every cell', () => {
  const cut = wood({ cells: true });
  const cells = createSceneryCells(cut.built.sceneryCells);
  const all = cells.counts().all;
  assert.deepEqual(cells.counts(), { shown: all, all });
  assert.equal(cells.update(new THREE.Vector3(0, 30, 0), null), false, 'nothing to change');
  assert.equal(cells.update(new THREE.Vector3(0, 30, 0), 55), true);
  const shown = cells.counts().shown;
  assert.ok(shown > 4 && shown < all / 2, `${shown} of ${all}`);
  const meshes = meshesOf(cut.built.sceneryCells);
  const hidden = meshes.filter((m) => !m.layers.isEnabled(0));
  assert.ok(hidden.length > 0 && hidden.every((m) => m.layers.isEnabled(PART_HIDDEN_LAYER) && m.visible), 'off layer 0, still visible to rays');
  assert.equal(cells.update(new THREE.Vector3(0, 30, 0), 55), false, 'the same view changes nothing');
  assert.equal(cells.update(new THREE.Vector3(0, 30, 0), null), true);
  assert.ok(meshes.every((m) => m.layers.isEnabled(0) && !m.layers.isEnabled(PART_HIDDEN_LAYER)));
  assert.deepEqual(createSceneryCells(null).counts(), { shown: 0, all: 0 });
});
