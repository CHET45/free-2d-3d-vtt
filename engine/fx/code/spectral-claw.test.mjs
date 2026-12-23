import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createCodeInstance } from './run.ts';

function scene() {
  const target = new THREE.Vector3(10, 1.1, 8);
  const env = {
    host: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), shownAt: () => true },
    block: { index: 0, type: 'code', life: 1.2, p: { dur: 1.2 }, code: { effect: 'spectral-claw', p: {
      on: { base: 'target', part: 'center', offset: [0, 0, 0] },
      from: { base: 'caster', part: 'center', offset: [0, 0, 0] },
      body: '#3d182a', color: '#e04a78', size: 1, strike: 0.55,
    } } },
    inst: { block: 0, r: 0, f: -1, t0: 0, t1: 1.2, seed: 7 },
    life: 1.2, rand: () => 0.5,
    place: (p, out) => out.copy(p.base === 'target' ? target : new THREE.Vector3(0, 1, 0)),
    figure: () => null, pose: () => null,
  };
  return { env, target };
}

test('a claw manifests at the target, strikes there, vanishes, and can seek in any order', () => {
  const { env, target } = scene();
  const inst = createCodeInstance(env);
  assert.ok(inst, 'the effect is available to real code blocks');
  const root = env.host.scene.children[0];
  inst.update(0, 0);
  assert.equal(root.visible, false);
  inst.update(0.55, 0.55 / 1.2);
  assert.equal(root.visible, true);
  const hand = root.getObjectByName('spectral-hand');
  assert.ok(hand.position.distanceTo(target) < 1.5, 'the hand appears beside the target, not beside the caster');
  assert.ok(root.getObjectByName('spectral-talons').geometry.attributes.position.count > 20, 'drawn claws');
  const pose = hand.matrix.clone();
  inst.update(1.2, 1);
  assert.equal(root.visible, false);
  inst.update(0.55, 0.55 / 1.2);
  assert.ok(hand.matrix.equals(pose), 'late joins and seeks give the same strike');
  inst.release();
  assert.equal(env.host.scene.children.length, 0);
});
