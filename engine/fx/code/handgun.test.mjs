// The pistol: it appears in the hand, comes up towards the target, fires (the muzzle flash, then the tracer, then the
// sparks at the target), kicks the figurine back for the shot, and is gone at the end; a function of t alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createCodeInstance } from './run.ts';

const FEET = new THREE.Vector3(0, 0, 0);
const TARGET = new THREE.Vector3(0, 1, 8);
const PARAMS = {
  on: { base: 'caster', part: 'feet', offset: [0, 0, 0] }, to: { base: 'target', part: 'center', offset: [0, 0, 0] },
  color: '#ffd27a', body: '#2a2b30', fire: 0.45, shots: 2, every: 0.18, size: 1.4,
};

function env() {
  const turns = [];
  const actor = { facing: () => 0, pose: () => ({ turn: (yaw, pitch) => turns.push(pitch) }) };
  return {
    turns,
    host: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), shownAt: () => true },
    block: { index: 0, type: 'code', life: 1.2, p: { dur: 1.2 }, code: { effect: 'handgun', p: PARAMS } },
    inst: { block: 0, r: 0, f: -1, t0: 0, t1: 1.2, seed: 7 },
    life: 1.2,
    rand: () => 0.5,
    place: (p, out) => out.copy(p.base === 'caster' ? FEET : TARGET),
    figure: () => ({ token: 't1', actor, height: 1.7, radius: 0.3 }),
    pose: () => null,
  };
}

const parts = (e) => {
  const kids = e.host.scene.children[0].children;
  return { gun: kids.find((c) => c.isGroup), flash: kids.find((c) => c.isMesh && c.geometry.type === 'ShapeGeometry'), trace: kids.find((c) => c.isMesh && c.geometry.type === 'CylinderGeometry'), sparks: kids.find((c) => c.isInstancedMesh) };
};

test('handgun: up at the aim by the shot, flash then tracer then sparks, a kick of the figurine, gone at the end', () => {
  const e = env();
  const inst = createCodeInstance(e);
  const { gun, flash, trace, sparks } = parts(e);
  inst.update(0, 0);
  assert.equal(gun.visible, false, 'nothing at the very start');
  inst.update(0.44, 0);
  assert.ok(gun.visible);
  const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(gun.quaternion);
  const toTarget = TARGET.clone().sub(gun.position).normalize();
  assert.ok(nose.dot(toTarget) > 0.99, `aims at the target: ${nose.dot(toTarget)}`);
  inst.update(0.47, 0);
  assert.equal(flash.visible, true);
  assert.equal(trace.visible, true);
  assert.equal(sparks.visible, false, 'the sparks wait for the tracer to arrive');
  assert.ok(e.turns.length > 0 && e.turns.at(-1) < 0, 'the figurine leans back with the shot');
  inst.update(0.6, 0);
  assert.equal(flash.visible, false);
  assert.equal(sparks.visible, true);
  inst.update(0.64, 0);
  assert.equal(flash.visible, true, 'the second shot');
  inst.update(1.2, 1);
  assert.equal(gun.visible, false, 'gone at the end');
  // the same t draws the same pistol
  inst.update(0.44, 0);
  const a = gun.matrix.clone();
  inst.update(0.9, 0);
  inst.update(0.44, 0);
  assert.ok(gun.matrix.equals(a));
  inst.release();
  assert.equal(e.host.scene.children.length, 0);
});
