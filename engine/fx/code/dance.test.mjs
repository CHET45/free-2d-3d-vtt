// The dance: the figurine's pose bobs, leans and spins to the beat as a function of t alone, comes to rest at the end,
// and the ring and sparks follow its feet. The figurine is a stand-in that records what is written into its pose.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { FT } from '../../../shared/units.ts';
import { createCodeInstance } from './run.ts';

const FEET = new THREE.Vector3(1, 0, 2);
const PARAMS = {
  on: { base: 'caster', part: 'feet', offset: [0, 0, 0] }, color: '#d9a441', color2: null, tempo: 2, bounce: 0.5, sway: 10, spin: 8,
  ring: 4 * FT, sparks: 6, in: 0.5, out: 0.8,
};

function env(life = Infinity) {
  const writes = [];
  const actor = {
    pose: () => {
      const w = { move: [0, 0, 0], turn: [0, 0, 0] };
      writes.push(w);
      return { move: (x, y, z) => (w.move = [x, y, z]), turn: (yaw, pitch = 0, roll = 0) => (w.turn = [yaw, pitch, roll]) };
    },
  };
  return {
    writes,
    host: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), shownAt: () => true },
    block: { index: 0, type: 'code', life: 6, p: { dur: 6 }, code: { effect: 'dance', p: PARAMS } },
    inst: { block: 0, r: 0, f: -1, t0: 0, t1: 6, seed: 3 },
    life,
    quality: 'high',
    rand: () => 0.5,
    place: (_p, out) => out.copy(FEET),
    figure: () => ({ token: 't1', actor, height: 1.7, radius: 0.3 }),
    pose: () => null,
  };
}

test('dance: a bob on every beat, a lean every two, a spin over the end of a phrase; the same pose for the same t', () => {
  const e = env();
  const inst = createCodeInstance(e);
  inst.update(10.25, 0); // half a beat at 2 beats a second: the top of the bob
  const top = e.writes.at(-1);
  assert.ok(Math.abs(top.move[1] - 0.5 * FT) < 1e-6, `bob ${top.move[1]}`);
  assert.ok(top.turn[2] > 0, 'leans one way');
  inst.update(10.75, 0);
  assert.ok(e.writes.at(-1).turn[2] < 0, 'and the other way a beat later');
  const n = e.writes.length;
  inst.update(0, 0);
  assert.equal(e.writes.length, n, 'nothing at the very start: it rises over `in`');
  // beat 7 of an 8-beat phrase: half way round
  inst.update(3.5, 0);
  assert.ok(Math.abs(e.writes.at(-1).turn[0] - Math.PI) < 1e-6);
  inst.update(10.25, 0);
  assert.deepEqual(e.writes.at(-1), top);
  inst.release();
});

test('dance: it rests once taken off and faded; the ring lies at the feet', () => {
  const e = env(5);
  const inst = createCodeInstance(e);
  const before = e.writes.length;
  inst.update(5.5, 0);
  assert.equal(e.writes.length, before, 'no pose after the fade');
  inst.update(4.25, 0);
  const ring = e.host.scene.children[0].children.find((c) => c.isMesh && !c.isInstancedMesh);
  assert.ok(Math.abs(ring.position.x - FEET.x) < 1e-9 && Math.abs(ring.position.z - FEET.z) < 1e-9);
  assert.ok(ring.material.opacity > 0);
  inst.release();
  assert.equal(e.host.scene.children.length, 0);
});
