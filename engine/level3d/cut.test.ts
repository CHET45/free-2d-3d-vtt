// A model cut at heights: a wall that spans them is cut level, and every half of it is closed again.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { buildSolids } from '../../shared/sight/solids.ts';
import { drain } from '../core/steps.ts';
import { cutAt } from './cut.ts';
import type { Part } from './cut.ts';

const part = (geometry: THREE.BufferGeometry, matrix = new THREE.Matrix4()): Part => {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  // the model stands by itself: its meshes keep their places in it, the matrix is that of the world
  mesh.updateMatrixWorld();
  return { mesh, matrix };
};
const box = (from: [number, number, number], to: [number, number, number]): THREE.BufferGeometry => {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const size = b.clone().sub(a);
  return new THREE.BoxGeometry(size.x, size.y, size.z).translate(...a.add(b).multiplyScalar(0.5).toArray());
};
/** The triangles of a piece in the world. */
const world = (group: THREE.Group, matrix = new THREE.Matrix4()): Float32Array[] => group.children.map((o) => {
  const { geometry } = o as THREE.Mesh;
  const g = geometry.toNonIndexed().applyMatrix4(matrix);
  const p = g.attributes.position.array as Float32Array;
  if (matrix.determinant() < 0) for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) [p[i + 3 + k], p[i + 6 + k]] = [p[i + 6 + k], p[i + 3 + k]];
  return p;
});
/** What faces straight up and what faces straight down at a height, square metres. */
const faces = (tris: Float32Array[], y: number): number[] => {
  const area = [0, 0];
  for (const p of tris) {
    for (let i = 0; i < p.length; i += 9) {
      if (![1, 4, 7].every((k) => Math.abs(p[i + k] - y) < 1e-4)) continue;
      const a = ((p[i + 5] - p[i + 2]) * (p[i + 6] - p[i]) - (p[i + 3] - p[i]) * (p[i + 8] - p[i + 2])) / 2;
      area[a > 0 ? 0 : 1] += Math.abs(a);
    }
  }
  return area.map((a) => Math.round(a * 1000) / 1000);
};
const span = (tris: Float32Array[]): number[] => {
  const ys = tris.flatMap((p) => [...p].filter((_, i) => i % 3 === 1));
  return [Math.min(...ys), Math.max(...ys)].map((y) => Math.round(y * 1000) / 1000);
};
const closed = (tris: Float32Array[]): void => {
  const { report } = buildSolids(tris);
  assert.deepEqual([report.thickened, report.flipped, report.dropped], [0, 0, 0], `${report.closed} closed`);
};

test('a wall through three storeys is cut at both heights, and each piece has its top and its underside', () => {
  const pieces = drain(cutAt([part(box([0, 0, 0], [6, 9, 0.2]))], [3, 6])).map((g) => world(g));
  assert.deepEqual(pieces.map(span), [[0, 3], [3, 6], [6, 9]]);
  for (const p of pieces) closed(p);
  assert.deepEqual([faces(pieces[0], 3), faces(pieces[1], 3), faces(pieces[1], 6), faces(pieces[2], 6)], [[1.2, 0], [0, 1.2], [1.2, 0], [0, 1.2]]);
});

test('walls round a yard in one mesh: the cover is as wide as the walls and leaves the yard open', () => {
  const shape = new THREE.Shape([[0, 0], [8, 0], [8, 6], [0, 6]].map(([x, y]) => new THREE.Vector2(x, y)));
  shape.holes.push(new THREE.Path([[0.3, 0.3], [0.3, 5.7], [7.7, 5.7], [7.7, 0.3]].map(([x, y]) => new THREE.Vector2(x, y))));
  // drawn flat, it goes up as it is stood up
  const ring = new THREE.ExtrudeGeometry(shape, { depth: 5, bevelEnabled: false }).rotateX(-Math.PI / 2);
  for (const matrix of [new THREE.Matrix4(), new THREE.Matrix4().makeScale(-0.5, 0.5, 0.5), new THREE.Matrix4().makeRotationY(0.7)]) {
    const k = matrix.getMaxScaleOnAxis();
    const [under, over] = drain(cutAt([part(ring, matrix)], [2 * k])).map((g) => world(g, matrix));
    closed(under);
    closed(over);
    const wide = Math.round((48 - 7.4 * 5.4) * k * k * 1000) / 1000;
    assert.deepEqual([faces(under, 2 * k), faces(over, 2 * k)], [[wide, 0], [0, wide]]);
  }
});

test('a wall of two materials is closed over both; an open sheet stays one', () => {
  const g = box([0, 0, 0], [4, 5, 0.3]);
  const half = (from: number, to: number): THREE.BufferGeometry => {
    const out = g.clone();
    out.setIndex([...g.index!.array].slice(from, to));
    return out;
  };
  const [under] = drain(cutAt([part(half(0, 18)), part(half(18, 36))], [2])).map((x) => world(x));
  assert.deepEqual(faces(under, 2), [1.2, 0]);
  const sheet = new THREE.PlaneGeometry(4, 4);
  const cut = drain(cutAt([part(sheet)], [1])).map((x) => world(x));
  assert.deepEqual(cut.map(span), [[-2, 1], [1, 2]]);
  assert.deepEqual(faces(cut[0], 1), [0, 0]);
});

test('what ends at a height or begins there is not touched', () => {
  const wall = box([0, 0, 0], [4, 3, 0.3]), slab = box([0, 3, 0], [4, 3.2, 4]);
  const [under, over] = drain(cutAt([part(wall), part(slab)], [3])).map((x) => world(x));
  assert.deepEqual([under.length, over.length], [1, 1]);
  assert.deepEqual([under[0].length, over[0].length], [108, 108], 'twelve triangles each');
  assert.deepEqual(span(under), [0, 3]);
});

test('the texture and the light of a wall go on over the cut', () => {
  const [under] = drain(cutAt([part(box([0, 0, 0], [4, 4, 0.2]))], [1]));
  const { position, normal, uv } = (under.children[0] as THREE.Mesh).geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (normal.getZ(i) > 0.9) assert.ok(Math.abs(uv.getY(i) - position.getY(i) / 4) < 1e-6);
    if (Math.abs(position.getY(i) - 1) < 1e-6 && normal.getY(i) > 0.5) assert.deepEqual([normal.getX(i), normal.getY(i), normal.getZ(i)], [0, 1, 0]);
  }
});
