// The sight of a scene over the limits: its triangles are merged as little as brings it under them, a scene within them
// stays as it is drawn, and when nothing helps the GM hears which parts are the heavy ones.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { LIMITS } from '../shared/limits.ts';
import { buildSolids, trianglesOf } from '../shared/sight/solids.ts';
import { indexTriangles, segmentBlocker } from '../shared/sight/tris.ts';
import type { Materials } from './core/materials.ts';
import { createBuilder } from './scene.ts';
import { createScenePieces } from './scene-pieces.ts';
import { sceneSight, sightParts, sightProblem } from './sight.ts';

/** The sight of a scene of these surfaces, each a mesh of that name. */
function seen(meshes: Record<string, THREE.BufferGeometry>) {
  const root = new THREE.Scene();
  const { builder, finish } = createBuilder({ title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {} }, root, {} as Materials);
  for (const [name, g] of Object.entries(meshes)) {
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    mesh.name = name;
    builder.sight(mesh);
    root.add(mesh);
  }
  const built = finish();
  return { sight: sceneSight(root, built, createScenePieces(built)), parts: sightParts(root, built).map((p) => p.tris) };
}
/** A wall in the plane z = 0 from x = 0, n squares of a quarter of a metre long and high, with a doorway of 2 by 2 m. */
function wall(n: number, bump = 0): THREE.BufferGeometry {
  const at: number[] = [];
  const p = (i: number, j: number) => [i / 4, j / 4, i % n === 0 || j % n === 0 ? 0 : bump * Math.sin(i) * Math.sin(j * 0.9)];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i >= 8 && i < 16 && j < 8) continue;
    at.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1), ...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
}
/** Leaves that touch nowhere, a triangle each, big enough to hide a figure. */
function leaves(n: number): THREE.BufferGeometry {
  const at: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [i % 50, 5 + Math.floor(i / 2500), Math.floor(i / 50) % 50];
    at.push(x, y, z, x + 0.7, y, z, x, y + 0.2, z + 0.7);
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
}

test('a scene within the limits is as it is drawn, to the byte', () => {
  const { sight, parts } = seen({ n0: wall(24), n1: leaves(40) });
  assert.equal(sight.merged, 0);
  assert.deepEqual(sight.heavy, []);
  const { mesh } = buildSolids(parts);
  assert.deepEqual([sight.geometry.mesh.indices, sight.geometry.mesh.vertices], [mesh.indices, mesh.vertices]);
  assert.equal(sightProblem(sight), null);
});

test('a flat wall and a rough one over the limits are merged, and hide what they hid', () => {
  for (const [n, bump, merged, others] of [[182, 0, 0.001, 0], [100, 0.02, 0.03, 60_000]]) {
    const { sight } = seen({ n0: wall(n, bump), ...(others === 0 ? {} : { n1: leaves(others) }) });
    const { mesh } = sight.geometry;
    assert.equal(sightProblem(sight), null);
    assert.equal(sight.merged, merged);
    assert.ok(mesh.indices.length / 3 < LIMITS.sight.tris);
    assert.equal(new Set(mesh.indices).size, mesh.vertices.length / 3, 'no point is left that no triangle has');
    const ix = indexTriangles(trianglesOf(mesh));
    const cut = (x: number, y: number) => segmentBlocker(ix, x, y, 2, x, y, -2, -1) >= 0;
    for (let x = 0.05; x < n / 4; x += 0.37) for (let y = 0.05; y < 4.9; y += 0.31) {
      const door = x > 1.99 && x < 4.01 && y < 2.01;
      assert.equal(cut(x, y), !door || x < 2 || x > 4 || y > 2, `${x},${y}`);
    }
  }
});

test('what no merging helps is refused by the names of its heaviest parts, as the GM knows them', () => {
  const { sight } = seen({ n0: wall(8), n1: leaves(63_000) });
  assert.deepEqual(sight.heavy, ['n1']);
  const text = (called?: (part: string) => string) => sightProblem(sight, called)?.text;
  assert.equal(text(), 'Сцена слишком подробная (в расчёт обзора вошло 504\u{a0}012 треугольников, можно 500\u{a0}000; тяжелее всего: n1; упростите это в редакторе моделей)');
  assert.match(text((part) => (part === 'n1' ? 'Tree' : '')) ?? '', /тяжелее всего: Tree; упростите/);
  assert.equal(text(() => ''), 'Сцена слишком подробная (в расчёт обзора вошло 504\u{a0}012 треугольников, можно 500\u{a0}000; упростите самые густые сетки в редакторе моделей)');
});
