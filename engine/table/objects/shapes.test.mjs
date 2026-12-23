// The geometry of an object's own shape: the four kinds, their bounds against the numbers of the spec, a colour per
// vertex, the origin in the middle of the base, the material kinds kept apart, and the cost on a weak device.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { shapeBounds } from '../../../shared/objects/shapes.ts';
import { HEAVY_VERTS } from './budget.ts';
import { buildShape, shapeVerts } from './shapes.ts';

const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;

function boundsOf(meshes) {
  const box = new THREE.Box3();
  for (const m of meshes) {
    m.geometry.computeBoundingBox();
    box.union(m.geometry.boundingBox);
  }
  return box;
}

function assertBounds(shape, meshes, eps = 1e-4) {
  const want = shapeBounds(shape);
  const got = boundsOf(meshes);
  for (let i = 0; i < 3; i++) {
    assert.ok(near(got.min.getComponent(i), want.min[i], eps), `min ${i}: ${got.min.getComponent(i)} vs ${want.min[i]}`);
    assert.ok(near(got.max.getComponent(i), want.max[i], eps), `max ${i}: ${got.max.getComponent(i)} vs ${want.max[i]}`);
  }
}

function assertColours(meshes, hex) {
  const want = new THREE.Color(hex);
  for (const m of meshes) {
    const pos = m.geometry.getAttribute('position');
    const col = m.geometry.getAttribute('color');
    assert.ok(col, 'a colour attribute');
    assert.equal(col.count, pos.count);
    assert.ok(m.geometry.getAttribute('normal'), 'normals');
    assert.equal(m.geometry.index, null, 'not indexed: a batch copies vertices and finds the owner of a face by its range');
    if (hex) for (let i = 0; i < col.count; i++) assert.ok(near(col.getX(i), want.r) && near(col.getY(i), want.g) && near(col.getZ(i), want.b));
  }
}

test('parts: a box, a cylinder, a cone and a ball meet their numbers, the origin at the middle of the base', () => {
  const shape = {
    kind: 'parts',
    parts: [
      { kind: 'box', size: [1, 2, 0.5], at: [0, 0, 0], color: '#336699' },
      { kind: 'cyl', r: 0.3, h: 1, at: [1, 0, 0], color: '#336699' },
      { kind: 'cyl', r: 0.2, top: 0, h: 0.5, at: [-1, 0, 0.5], color: '#336699' },
      { kind: 'ball', r: 0.25, at: [0, 2.25, 0], color: '#336699' },
    ],
  };
  const meshes = buildShape(shape);
  assert.deepEqual(meshes.map((m) => m.mat), ['matte']);
  assertBounds(shape, meshes);
  assertColours(meshes, '#336699');
  assert.ok(near(boundsOf(meshes).min.y, 0));
});

test('a turned box keeps its numbers, and the materials of the parts are kept apart', () => {
  const shape = {
    kind: 'parts',
    parts: [
      { kind: 'box', size: [1, 1, 0.4], at: [0, 0, 0], ry: Math.PI / 6, color: '#aa0000' },
      { kind: 'box', size: [0.8, 0.6, 0.05], at: [0, 1, 0.2], color: '#99ccff', mat: 'glass' },
      { kind: 'ball', r: 0.1, at: [0, 1.8, 0], color: '#ffee00', mat: 'glow' },
    ],
  };
  const meshes = buildShape(shape);
  assert.deepEqual(meshes.map((m) => m.mat).sort(), ['glass', 'glow', 'matte']);
  assertBounds(shape, meshes);
  assertColours(meshes.filter((m) => m.mat === 'glass'), '#99ccff');
  assertColours(meshes.filter((m) => m.mat === 'matte'), '#aa0000');
});

test('a tube of two points is a straight cylinder with round ends', () => {
  const shape = { kind: 'tube', pts: [[0, 0.5, 0], [2, 0.5, 0]], r: 0.1, color: '#808080', mat: 'metal' };
  const meshes = buildShape(shape);
  assert.deepEqual(meshes.map((m) => m.mat), ['metal']);
  assertBounds(shape, meshes, 2e-3);
  assertColours(meshes, '#808080');
  // nothing of it bulges between the ends: every vertex is within r of the axis
  const pos = meshes[0].geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++) assert.ok(Math.hypot(pos.getY(i) - 0.5, pos.getZ(i)) <= 0.1 + 1e-6);
});

test('a tube of many points: its resolution is a matter of the page, a weak device builds fewer vertices', () => {
  const pts = Array.from({ length: 40 }, (_, i) => [i * 0.1, 0.3 + 0.2 * Math.sin(i / 3), 0.1 * Math.cos(i / 4)]);
  const shape = { kind: 'tube', pts, r: 0.05, color: '#123456' };
  const full = buildShape(shape);
  const weak = buildShape(shape, { weak: true });
  assert.ok(shapeVerts(full) > shapeVerts(weak));
  assert.ok(shapeVerts(full) > HEAVY_VERTS, 'a long drawing is a heavy shape');
  assertColours(full, '#123456');
});

test('prisms of both axes meet their outline and height', () => {
  const outline = [[-1, 0], [1, 0], [1.2, 0.8], [0, 1.4], [-1, 0.8]];
  const lying = { kind: 'prism', axis: 'y', outline, h: 0.3, color: '#556b2f' };
  const standing = { kind: 'prism', axis: 'z', outline, h: 0.2, color: '#556b2f' };
  assertBounds(lying, buildShape(lying));
  assertBounds(standing, buildShape(standing));
  assertColours(buildShape(lying), '#556b2f');
  // the faces look outwards: the signed volume is positive
  const volume = (meshes) => {
    let v = 0;
    const pos = meshes[0].geometry.getAttribute('position');
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      v += a.dot(b.cross(c)) / 6;
    }
    return v;
  };
  assert.ok(volume(buildShape(lying)) > 0);
  assert.ok(volume(buildShape(standing)) > 0);
});

test('a model is its stand-in box: 0.6 × height wide, in its colour', () => {
  const shape = { kind: 'model', asset: 'a1b2c3', yaw: 0, height: 2, color: '#884422' };
  const meshes = buildShape(shape);
  assert.equal(meshes.length, 1);
  assertBounds(shape, meshes);
  assertColours(meshes, '#884422');
});

test('shapeVerts counts the vertices of every geometry', () => {
  const meshes = buildShape({ kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#fff' }] });
  assert.equal(shapeVerts(meshes), 36);
});
