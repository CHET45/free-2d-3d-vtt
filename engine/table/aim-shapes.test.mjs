// The aim as numbers: what is ready, which figurines the shape touches, where a relocating caster lands, how far
// beyond the range; and where each drawn shape lies. Aiming and the lab's preview both stand on these.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { aimData, createAimShapes, placeShape, solveAim } from './aim-shapes.ts';

const FT = 0.3048;
const caster = { id: 'me', p: [0, 0, 0], r: 0.4, ry: 0 };
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test('kind self without an area is ready at once and aims at the caster', () => {
  const input = { target: { kind: 'self' }, range: null, caster, picked: null, ground: null, others: [] };
  const s = solveAim(input);
  assert.equal(s.ready, true);
  assert.deepEqual(s.point, [0, 0, 0]);
  assert.equal(s.area, null);
  assert.deepEqual(aimData(input, s, null), { token: null, point: null, targets: [], dest: null });
});

test('kind self with a circle takes the figurines inside it, never the caster', () => {
  const others = [
    { id: 'a', p: [2, 0, 0], r: 0.4 },
    { id: 'b', p: [9, 0, 0], r: 0.4 },
    { id: 'me', p: [0, 0, 0], r: 0.4 },
  ];
  const input = { target: { kind: 'self', area: { shape: 'circle', radius: 10 } }, range: null, caster, picked: null, ground: null, others };
  const s = solveAim(input);
  assert.equal(s.ready, true);
  assert.deepEqual(s.targets, ['a']);
  assert.equal(s.area.shape, 'circle');
  near(s.area.r, 10 * FT);
});

test('kind token waits for a figurine, then aims at its feet and leaves it out of the targets', () => {
  const target = { kind: 'token', area: { shape: 'circle', radius: 5 } };
  const waiting = solveAim({ target, range: 30, caster, picked: null, ground: null, others: [] });
  assert.equal(waiting.ready, false);

  const picked = { id: 'foe', p: [6, 0, 0], r: 0.4 };
  const others = [picked, { id: 'friend', p: [6.5, 0, 0], r: 0.4 }];
  const input = { target, range: 30, caster, picked, ground: null, others };
  const s = solveAim(input);
  assert.equal(s.ready, true);
  assert.deepEqual(s.point, [6, 0, 0]);
  assert.deepEqual(s.targets, ['friend']);
  near(s.distance, 6 / FT);
  assert.equal(s.over, null);
  assert.deepEqual(aimData(input, s, null), { token: 'foe', point: null, targets: ['friend'], dest: null });
});

test('beyond the range by more than half a foot sets over, in feet', () => {
  const ground = [30 * FT + 0.3, 0, 0];
  const s = solveAim({ target: { kind: 'point' }, range: 30, caster, picked: null, ground, others: [] });
  near(s.over, 0.3 / FT, 1e-6);
  const inside = solveAim({ target: { kind: 'point' }, range: 30, caster, picked: null, ground: [30 * FT + 0.4 * FT, 0, 0], others: [] });
  assert.equal(inside.over, null);
});

test('kind point sends the ground point; kind direction sends the raw point and aims at the far end', () => {
  const point = solveAim({ target: { kind: 'point' }, range: null, caster, picked: null, ground: [3, 0, 4], others: [] });
  assert.deepEqual(point.point, [3, 0, 4]);
  const input = { target: { kind: 'direction', area: { shape: 'line', length: 20, width: 5 } }, range: null, caster, picked: null, ground: [3, 0, 4], others: [] };
  const s = solveAim(input);
  near(s.point[0], 0.6 * 20 * FT);
  near(s.point[2], 0.8 * 20 * FT);
  assert.deepEqual(aimData(input, s, null).point, [3, 0, 4]);
});

test('a relocating caster lands one base short of a picked figurine, or on the point', () => {
  const picked = { id: 'foe', p: [5, 0, 0], r: 0.5 };
  const rush = solveAim({ target: { kind: 'token', relocate: 'caster' }, range: null, caster, picked, ground: null, others: [] });
  near(rush.dest[0], 5 - 0.4 - 0.5);
  const step = solveAim({ target: { kind: 'point', relocate: 'caster' }, range: null, caster, picked: null, ground: [4, 0, 1], others: [] });
  assert.deepEqual(step.dest, [4, 0, 1]);
  const input = { target: { kind: 'point', relocate: 'caster' }, range: null, caster, picked: null, ground: [4, 0, 1], others: [] };
  assert.deepEqual(aimData(input, step, [4, 0.2, 1]).dest, [4, 0.2, 1]);
  assert.equal(solveAim({ target: { kind: 'point' }, range: null, caster, picked: null, ground: [4, 0, 1], others: [] }).dest, null);
});

test('targets stop at the cast limit', () => {
  const others = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, p: [Math.cos(i), 0, Math.sin(i)], r: 0.3 }));
  const s = solveAim({ target: { kind: 'self', area: { shape: 'circle', radius: 20 } }, range: null, caster, picked: null, ground: null, others });
  assert.equal(s.targets.length, 16);
});

test('each shape lies where the area is: forward is local +Z', () => {
  const circle = placeShape({ shape: 'circle', c: [1, 2, 3], r: 4 });
  assert.deepEqual([circle.size, circle.at], [[4, 4], [1, 2, 3]]);
  const cone = placeShape({ shape: 'cone', apex: [0, 0, 0], dir: [1, 0], len: 6, half: 0.5 });
  near(cone.ry, Math.PI / 2);
  assert.deepEqual([cone.size, cone.half], [[6, 6], 0.5]);
  const line = placeShape({ shape: 'line', from: [0, 0, 0], dir: [0, 1], len: 10, w: 2 });
  assert.deepEqual([line.size, line.at], [[2, 10], [0, 0, 5]]);
  const rect = placeShape({ shape: 'rect', c: [3, 0, 3], dir: [0, -1], len: 4, w: 2 });
  assert.deepEqual(rect.at, [3, 0, 3]);
  near(Math.abs(rect.ry), Math.PI);
  assert.notEqual(circle.shape, line.shape);
  assert.equal(line.shape, rect.shape);
});

test('the shapes draw over the scene, take one colour, fade and go away', () => {
  const parent = new THREE.Group();
  const painted = [];
  const prims = { paint: (p, style, color, color2) => painted.push([style, color, color2]) };
  const shapes = createAimShapes(parent, prims);
  const group = parent.children[0];
  const [ring, area, link] = group.children;
  for (const o of [ring, area, link]) {
    assert.equal(o.material.depthTest, false);
    assert.equal(o.renderOrder, 11);
    assert.equal(o.visible, false);
  }
  shapes.ring([1, 0, 1], 9);
  assert.equal(ring.visible, true);
  assert.equal(ring.material.uniforms.uSize.value.x, 9);
  assert.deepEqual(ring.position.toArray(), [1, 0, 1]);
  shapes.area({ shape: 'cone', apex: [0, 0, 0], dir: [0, 1], len: 3, half: 0.4 });
  assert.equal(area.visible, true);
  shapes.link([0, 0, 0], [2, 0, 0]);
  assert.equal(link.visible, true);
  shapes.tint('#ffb84d');
  assert.ok(painted.some(([, color]) => color === '#ffb84d'));
  shapes.opacity(0.5);
  assert.equal(area.material.uniforms.uAlpha.value, 0.5);
  shapes.hide();
  assert.ok([ring, area, link].every((o) => !o.visible));
  shapes.dispose();
  assert.equal(parent.children.length, 0);
});
