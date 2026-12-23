// The code effect runner leaves nothing behind whatever the effect does, and the worked example draws its ring of
// gates as a function of time alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { CODE_FX } from '../../../shared/fx/code-catalog.ts';
import { FT } from '../../../shared/units.ts';
import { CODE_IMPL } from './index.ts';
import { createCodeInstance } from './run.ts';

const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not ${b}`);
const CENTRE = new THREE.Vector3(2, 0.03, -1);
const PARAMS = { on: { base: 'point', part: 'feet', offset: [0, 0, 0] }, radius: 20 * FT, count: 8, height: 14 * FT, rise: 1.2, color: '#aabbcc' };

function env(o = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const life = o.life ?? 8;
  return {
    host: { scene, camera, shownAt: () => o.shown ?? true },
    block: { index: 0, type: 'code', life, p: { dur: life }, code: o.code === undefined ? { effect: 'gate-ring', p: PARAMS } : o.code },
    inst: { block: 0, r: 0, f: -1, t0: 0, t1: life, seed: 5 },
    life,
    rand: () => 0.5,
    place: (_p, out) => out.copy(CENTRE),
    figure: () => null,
    pose: () => null,
  };
}

/** Whether dispose() was called on a geometry, material or texture, from now on. */
function watch(resource) {
  const seen = { disposed: false };
  resource.addEventListener('dispose', () => (seen.disposed = true));
  return seen;
}

const gatesOf = (e) => e.host.scene.children[0]?.children.find((c) => c.isInstancedMesh);

test('CODE_IMPL has a module for every code effect of the catalogue', () => {
  assert.deepEqual(Object.keys(CODE_IMPL).sort(), Object.keys(CODE_FX).sort());
});

test('an effect this build does not have, or a block without one, gives null and adds nothing', () => {
  const unknown = env({ code: { effect: 'no-such-effect', p: {} } });
  assert.equal(createCodeInstance(unknown), null);
  assert.equal(unknown.host.scene.children.length, 0);
  assert.equal(createCodeInstance(env({ code: null })), null);
});

test('the effect builds under its own group in the scene; release removes it and disposes what it registered', () => {
  const e = env();
  const inst = createCodeInstance(e);
  assert.ok(inst);
  assert.equal(e.host.scene.children.length, 1);
  const gates = gatesOf(e);
  assert.ok(gates, 'the gates are under the group');
  inst.update(1, 1 / 8);
  const geometry = watch(gates.geometry);
  const material = watch(gates.material);
  const buffers = watch(gates);
  inst.release();
  assert.equal(e.host.scene.children.length, 0);
  assert.ok(geometry.disposed, 'geometry');
  assert.ok(material.disposed, 'material');
  assert.ok(buffers.disposed, 'the instance buffers of an InstancedMesh, registered or not');
});

test('a failing create leaves nothing behind and the error reaches the runtime', () => {
  const original = CODE_IMPL['gate-ring'];
  const geometry = new THREE.BoxGeometry();
  const seen = watch(geometry);
  CODE_IMPL['gate-ring'] = {
    create(codeEnv) {
      codeEnv.root.add(new THREE.Mesh(codeEnv.own(geometry)));
      throw new Error('broken effect');
    },
  };
  try {
    const e = env();
    assert.throws(() => createCodeInstance(e), /broken effect/);
    assert.equal(e.host.scene.children.length, 0);
    assert.ok(seen.disposed);
  } finally {
    CODE_IMPL['gate-ring'] = original;
  }
});

test('the effect gets the camera, the root and its parameters; its own dispose runs on release, once', () => {
  const original = CODE_IMPL['gate-ring'];
  const seen = {};
  let disposals = 0;
  CODE_IMPL['gate-ring'] = {
    create(codeEnv, p) {
      Object.assign(seen, { camera: codeEnv.camera, root: codeEnv.root, p, life: codeEnv.life });
      return { update() {}, dispose: () => disposals++ };
    },
  };
  try {
    const e = env();
    const inst = createCodeInstance(e);
    assert.equal(seen.camera, e.host.camera);
    assert.equal(seen.root.parent, e.host.scene);
    assert.equal(seen.p, PARAMS);
    assert.equal(seen.life, 8);
    inst.release();
    inst.release();
    assert.equal(disposals, 1);
  } finally {
    CODE_IMPL['gate-ring'] = original;
  }
});

function gatePositions(e) {
  const gates = gatesOf(e);
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  return Array.from({ length: gates.count }, (_, i) => {
    gates.getMatrixAt(i, m);
    return p.setFromMatrixPosition(m).clone();
  });
}

test('gate-ring: the gates stand in a ring, rise from the ground one after another and sink at the end', () => {
  const e = env();
  const inst = createCodeInstance(e);
  const h = 14 * FT;
  assert.equal(gatesOf(e).count, 8);
  inst.update(0, 0);
  for (const p of gatePositions(e)) {
    near(Math.hypot(p.x - CENTRE.x, p.z - CENTRE.z), 20 * FT, 1e-5, 'on the ring');
    near(p.y, CENTRE.y - h, 1e-5, 'below the ground at first');
  }
  inst.update(3, 3 / 8);
  for (const p of gatePositions(e)) near(p.y, CENTRE.y, 1e-5, 'risen');
  inst.update(0.6, 0.6 / 8);
  const rising = gatePositions(e).map((p) => p.y);
  assert.ok(rising[0] > rising[7], 'the first gate rises first');
  inst.update(8, 1);
  for (const p of gatePositions(e)) near(p.y, CENTRE.y - h, 1e-5, 'sunk by the end');
  inst.release();
});

test('gate-ring: a function of t alone, and hidden with its level', () => {
  const a = createCodeInstance(env());
  const eb = env();
  const b = createCodeInstance(eb);
  const ea = env();
  const a2 = createCodeInstance(ea);
  a2.update(2.2, 0.275);
  b.update(7, 0.875);
  b.update(0.1, 0.0125);
  b.update(2.2, 0.275);
  assert.deepEqual(gatePositions(eb), gatePositions(ea));
  const hidden = env({ shown: false });
  const c = createCodeInstance(hidden);
  c.update(2, 0.25);
  assert.equal(gatesOf(hidden).visible, false);
  for (const i of [a, a2, b, c]) i.release();
});
