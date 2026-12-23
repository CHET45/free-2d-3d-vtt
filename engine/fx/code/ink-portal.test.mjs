// The ink portal: a painting surface spreads open as an ink blot, a figurine may step into it (or out of it), and it
// closes at the end; small and at the hand, it is the mouth an item comes out of. A function of t alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { HAND } from '../../../shared/objects/carry.ts';
import { createCodeInstance } from './run.ts';

const FEET = new THREE.Vector3(2, 0, 3);
const BASE = {
  on: { base: 'caster', part: 'feet', offset: [0, 0, 0] },
  // resolved: lengths in metres (5 ft wide, 1.5 ft behind)
  width: 5 * 0.3048, tall: 1.4, back: 1.5 * 0.3048, hand: false, frame: true, pass: 'none', open: 0.6, close: 0.5, walk: 0.7,
  color: '#151515', color2: '#8c8c8c',
};

function env(params, life = 3) {
  const poses = [];
  const actor = {
    facing: () => 0,
    pose: () => {
      const p = { moved: new THREE.Vector3(), opacity: 1, chrome: true, scaled: 1 };
      poses.push(p);
      return {
        move: (x, y, z) => p.moved.add(new THREE.Vector3(x, y, z)),
        fade: (o) => { p.opacity *= o; },
        scale: (x) => { p.scaled *= x; },
        tint: () => {},
        hideChrome: () => { p.chrome = false; },
        turn: () => {},
        carry: () => {},
      };
    },
  };
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(2, 10, 13); // looking at the figurine from +Z
  return {
    poses,
    host: { scene: new THREE.Scene(), camera, shownAt: () => true },
    block: { index: 0, type: 'code', life, p: { dur: life }, code: { effect: 'ink-portal', p: { ...BASE, ...params } } },
    inst: { block: 0, r: 0, f: -1, t0: 0, t1: life, seed: 3 },
    life,
    rand: () => 0.5,
    place: (p, out) => out.copy(FEET),
    figure: () => ({ token: 't1', actor, height: 1.7, radius: 0.3 }),
    pose: () => null,
  };
}

const surface = (e) => e.host.scene.children[0].children.find((c) => c.isMesh);
const openOf = (m) => m.material.uniforms.uOpen.value;

test('ink-portal: closed at the start, open in the middle, closed again at the end', () => {
  const e = env({});
  const inst = createCodeInstance(e);
  assert.ok(inst, 'the effect is available to real code blocks');
  const m = surface(e);
  inst.update(0, 0);
  assert.equal(m.visible, false, 'nothing before it opens');
  inst.update(0.3, 0.1);
  assert.ok(openOf(m) > 0 && openOf(m) < 1, `half open: ${openOf(m)}`);
  inst.update(1.5, 0.5);
  assert.equal(openOf(m), 1);
  assert.ok(m.visible);
  inst.update(3, 1);
  assert.equal(m.visible, false, 'closed at the end');
  inst.release();
  assert.equal(e.host.scene.children.length, 0, 'nothing left behind');
});

test('ink-portal: an upright painting behind the figurine, away from the camera, standing on the ground, facing the camera', () => {
  const e = env({});
  const inst = createCodeInstance(e);
  const m = surface(e);
  inst.update(1.5, 0.5);
  const width = 5 * 0.3048;
  const height = width * 1.4;
  assert.ok(Math.abs(m.position.z - (FEET.z - 1.5 * 0.3048)) < 1e-6, `behind the figurine: ${m.position.z}`);
  assert.ok(Math.abs(m.position.x - FEET.x) < 1e-6);
  assert.ok(Math.abs(m.position.y - (FEET.y + height / 2)) < 1e-6, 'its bottom on the ground');
  assert.ok(Math.abs(m.scale.x - width) < 1e-6 && Math.abs(m.scale.y - height) < 1e-6);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(m.quaternion);
  assert.ok(normal.z > 0.99, 'its face turned to the camera');
});

test('ink-portal: pass "in" walks the figurine into the painting and keeps it gone until the end', () => {
  const e = env({ pass: 'in' });
  const inst = createCodeInstance(e);
  inst.update(0.2, 0);
  assert.equal(e.poses.length === 0 || e.poses.at(-1).opacity === 1, true, 'still standing while the painting opens');
  inst.update(0.42 + 0.35, 0);
  const mid = e.poses.at(-1);
  assert.ok(mid.moved.z < 0 && mid.moved.z > -1.5 * 0.3048, `on the way in: ${mid.moved.z}`);
  inst.update(2, 0);
  const gone = e.poses.at(-1);
  assert.ok(gone.opacity < 0.02, 'gone inside');
  assert.equal(gone.chrome, false, 'its ring and name go too');
  // the same t poses the same way
  inst.update(0.77, 0);
  assert.ok(e.poses.at(-1).moved.equals(mid.moved));
  inst.release();
});

test('ink-portal: pass "out" keeps the figurine hidden, then steps it out to where it stands', () => {
  const e = env({ pass: 'out' });
  const inst = createCodeInstance(e);
  inst.update(0.1, 0);
  assert.ok(e.poses.at(-1).opacity < 0.02, 'inside while the painting opens');
  const n = e.poses.length;
  inst.update(2.5, 0);
  const last = e.poses.length > n ? e.poses.at(-1) : undefined;
  assert.ok(last === undefined || (last.opacity === 1 && last.moved.length() < 1e-9), 'out and in its place');
  inst.release();
});

test('ink-portal: at the hand, a small painting stands where a thing given into the hand is held', () => {
  const e = env({ hand: true, width: 0.4, tall: 1, frame: false, back: 0 });
  const inst = createCodeInstance(e);
  const m = surface(e);
  inst.update(1, 0.3);
  // facing 0 (+Z): the right hand is towards −X
  const want = new THREE.Vector3(FEET.x - HAND.side, FEET.y + HAND.up, FEET.z + HAND.forward);
  assert.ok(m.position.distanceTo(want) < 1e-6, `at the hand: ${m.position.toArray()}`);
  assert.equal(m.material.uniforms.uFrame.value, 0);
  inst.release();
});
