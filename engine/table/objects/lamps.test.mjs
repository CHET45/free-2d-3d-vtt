// The light of things: which lamps shine for real, how one gives its light to another, what is left on weak settings.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createLamps, GLOWS, LIGHTS, rankLamps } from './lamps.ts';

const lamp = (id, x, o = {}) => ({ id, at: [x, 1, 0], floor: 0, r: 8, tone: 'fire', ...o });
const NIGHT = { weights: { day: 0, dusk: 0, night: 1 }, sun: 1, aimed: 'night' };
const DAY = { weights: { day: 1, dusk: 0, night: 0 }, sun: 1, aimed: 'day' };
const run = (l, x = 0, n = 60) => {
  let last = true;
  for (let i = 0; i < n; i++) last = l.tick(1 / 60, x, 0);
  return last;
};
const lightsOf = (scene) => {
  const out = [];
  scene.traverse((o) => o.isPointLight && out.push(o));
  return out;
};
const named = (scene, name) => {
  const out = [];
  scene.traverse((o) => o.name === name && out.push(o));
  return out;
};

test('the nearest shine; one that shines keeps its light until another is nearer by a metre; far ones are not drawn', () => {
  const row = Array.from({ length: 30 }, (_, i) => lamp(`l${i}`, i * 2));
  const r = rankLamps(row, 0, 0, new Set(), LIGHTS);
  assert.equal(r.drawn.length, GLOWS);
  assert.deepEqual([...r.shine].sort(), ['l0', 'l1', 'l2', 'l3']);
  const two = [lamp('a', 2), lamp('b', 1.5)];
  assert.deepEqual([...rankLamps(two, 0, 0, new Set(['a']), 1).shine], ['a']);
  assert.deepEqual([...rankLamps(two, -20, 0, new Set(['a']), 1).shine], ['a'], 'half a metre is not enough');
  assert.deepEqual([...rankLamps([lamp('a', 4), lamp('b', 1.5)], 0, 0, new Set(['a']), 1).shine], ['b']);
  assert.equal(rankLamps(two, 0, 0, new Set(), 0).shine.size, 0);
});

test('nothing is made without lamps; with them the number of lights is always the same, and a still table asks for no frames', () => {
  const scene = new THREE.Scene();
  const l = createLamps(scene);
  assert.equal(run(l), false);
  assert.equal(lightsOf(scene).length, 0);
  l.setTime(NIGHT);
  l.set([lamp('a', 0)]);
  assert.equal(l.tick(1 / 60, 0, 0), true);
  assert.equal(run(l), false, 'the fade ends');
  assert.equal(lightsOf(scene).length, LIGHTS);
  const lit = lightsOf(scene).filter((x) => x.intensity > 0);
  assert.equal(lit.length, 1);
  assert.deepEqual(lit[0].position.toArray(), [0, 1, 0]);
  const night = lit[0].intensity;
  l.setTime(DAY);
  run(l);
  assert.ok(lit[0].intensity < night / 2, 'by day a lamp does little');
  l.set([]);
  assert.equal(run(l), false);
  assert.equal(lightsOf(scene).length, LIGHTS);
  assert.ok(lightsOf(scene).every((x) => x.intensity === 0));
  assert.deepEqual(l.stats(), { drawn: 0, shining: 0 });
  l.dispose();
  assert.equal(scene.children.length, 0);
});

test('the view moves along a row of lamps: the lights go over to the nearest, never more than there are', () => {
  const scene = new THREE.Scene();
  const l = createLamps(scene);
  l.setTime(NIGHT);
  l.set(Array.from({ length: 12 }, (_, i) => lamp(`l${i}`, i * 5)));
  run(l, 0);
  assert.equal(l.stats().shining, LIGHTS);
  assert.equal(run(l, 55, 120), false);
  assert.equal(l.stats().shining, LIGHTS);
  assert.deepEqual(lightsOf(scene).map((x) => x.position.x).sort((a, b) => a - b), [40, 45, 50, 55]);
});

test('without extra lights a lamp is a glow and a pool of light on its floor, and no light counts', () => {
  const scene = new THREE.Scene();
  const l = createLamps(scene);
  l.setLights(false);
  l.setTime(NIGHT);
  l.set([lamp('a', 3, { floor: 2 })]);
  assert.equal(run(l), false);
  assert.equal(lightsOf(scene).length, 0);
  const [pool] = named(scene, 'lamp-pool');
  assert.ok(pool.position.y > 2 && pool.position.y < 2.1);
  assert.equal(pool.scale.x, 8);
  assert.equal(named(scene, 'lamp-glow').length, 1);
  l.setLights(true);
  run(l);
  assert.equal(l.stats().shining, 1);
  l.setLights(false);
  assert.equal(run(l), false);
  assert.ok(lightsOf(scene).every((x) => !x.visible));
});
