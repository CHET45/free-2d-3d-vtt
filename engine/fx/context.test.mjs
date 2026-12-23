// The cast context is a pure function of the event: the same event gives the same places on every screen.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createCastContext } from './context.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const fig = (token, p, ry = 0) => ({ token, p, ry, h: 1.7, r: 0.4 });

function event(over = {}) {
  return {
    id: 'c1', at: 1000, dur: 2, seed: 12345, by: '', name: 'Тест', icon: { glyph: '✦', color: '#7a5cff' },
    kind: 'point', area: null, caster: fig('k', [0, 0, 0]), targets: [], picked: false,
    point: [0, 0, 6], face: 0, move: null, committed: true, fx: { blocks: [] },
    ...over,
  };
}

function timeline(track = null) {
  return { blocks: [], instances: [], duration: 2, marks: {}, track, peak: { draws: 0, particles: 0, lights: 0, voices: 0 }, skipped: [] };
}

test('the aim frame points from the caster to the point, right = forward x up', () => {
  const c = createCastContext(event({ point: [3, 0, 0] }), timeline());
  near(c.forward.x, 1);
  near(c.forward.z, 0);
  near(c.right.x, 0);
  near(c.right.z, 1);
  assert.deepEqual(c.point.toArray(), [3, 0, 0]);
});

test('kind self, and a point at the caster\'s feet, face the caster\'s way', () => {
  const ry = Math.PI / 2;
  for (const ev of [event({ kind: 'self', face: null, point: [0, 0, 0], caster: fig('k', [0, 0, 0], ry) }), event({ point: [0, 0, 0.01], face: ry })]) {
    const c = createCastContext(ev, timeline());
    near(c.forward.x, 1, 1e-9);
    near(c.forward.z, 0, 1e-9);
  }
});

test('targets are the public targets followed by the hidden ones of a GM copy', () => {
  const ev = event({ targets: [fig('a', [1, 0, 0])], gm: { ability: 'x', audience: 'all', over: null, hidden: [fig('h', [2, 0, 0])] } });
  const c = createCastContext(ev, timeline());
  assert.deepEqual(c.targets.map((t) => t.token), ['a', 'h']);
  assert.deepEqual(createCastContext(event({ targets: [fig('a', [1, 0, 0])] }), timeline()).targets.map((t) => t.token), ['a']);
});

test('no area: area is null and every area point is the point itself', () => {
  const c = createCastContext(event(), timeline());
  assert.equal(c.area, null);
  assert.deepEqual(c.areaPoint(3, new THREE.Vector3()).toArray(), [0, 0, 6]);
});

test('area points are seeded by the cast and the repeat, and stay inside the shape', () => {
  const ev = event({ area: { shape: 'circle', radius: 10 } });
  const a = createCastContext(ev, timeline());
  const b = createCastContext(ev, timeline());
  assert.equal(a.area.shape, 'circle');
  const p0 = a.areaPoint(0, new THREE.Vector3());
  assert.deepEqual(b.areaPoint(0, new THREE.Vector3()).toArray(), p0.toArray(), 'the same on another screen');
  assert.notDeepEqual(a.areaPoint(1, new THREE.Vector3()).toArray(), p0.toArray());
  for (let r = 0; r < 20; r++) {
    const p = a.areaPoint(r, new THREE.Vector3());
    assert.ok(Math.hypot(p.x - a.area.c[0], p.z - a.area.c[2]) <= a.area.r + 1e-9);
  }
  const other = createCastContext({ ...ev, seed: 999 }, timeline());
  assert.notDeepEqual(other.areaPoint(0, new THREE.Vector3()).toArray(), p0.toArray(), 'another seed, another point');
});

test('path points sit at (r + 1) / repeats of the way', () => {
  const c = createCastContext(event({ point: [0, 2, 8] }), timeline());
  const p = c.pathPoint(0, 4, new THREE.Vector3());
  near(p.x, 0);
  near(p.y, 0.5);
  near(p.z, 2);
  assert.deepEqual(c.pathPoint(3, 4, new THREE.Vector3()).toArray(), [0, 2, 8]);
});

test('casterAt is null for a cast that does not move the caster', () => {
  assert.equal(createCastContext(event(), timeline()).casterAt(0.5, new THREE.Vector3()), null);
  assert.equal(createCastContext(event({ move: { from: [0, 0, 0], to: [0, 0, 6] } }), timeline()).casterAt(0.5, new THREE.Vector3()), null);
});

test('a run travels from, along an eased arc, to; before and after it holds', () => {
  const track = { t0: 1, t1: 2, mode: 'run', arc: 1, ease: 'linear' };
  const c = createCastContext(event({ move: { from: [0, 0, 0], to: [0, 0, 10] } }), timeline(track));
  const out = new THREE.Vector3();
  assert.deepEqual(c.casterAt(-0.3, out).toArray(), [0, 0, 0]);
  assert.deepEqual(c.casterAt(0.5, out).toArray(), [0, 0, 0]);
  const mid = c.casterAt(1.5, out);
  near(mid.z, 5);
  near(mid.y, 1, 1e-9);
  assert.deepEqual(c.casterAt(2, out).toArray(), [0, 0, 10]);
  assert.deepEqual(c.casterAt(3, out).toArray(), [0, 0, 10]);
});

test('a blink is at the start for the first half and at the end for the second', () => {
  const track = { t0: 0, t1: 1, mode: 'blink', arc: 0, ease: 'linear' };
  const c = createCastContext(event({ move: { from: [0, 0, 0], to: [4, 0, 0] } }), timeline(track));
  const out = new THREE.Vector3();
  assert.deepEqual(c.casterAt(0.4, out).toArray(), [0, 0, 0]);
  assert.deepEqual(c.casterAt(0.6, out).toArray(), [4, 0, 0]);
});
