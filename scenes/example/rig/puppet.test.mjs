// The example puppet: its step is a function of where it is on the segment, so two pages at different frame rates show
// the same pose at the same moment.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createPuppet } from './puppet.ts';

const env = { assetUrl: () => '', quality: false, weak: false, lighting: 'day', anisotropy: 1, viewport: new THREE.Vector2(800, 600), invalidate() {} };

/** The frame of a run along +Z at 2 m/s, `t` seconds in. */
const frame = (t, dt) => ({
  now: 1000 + t, dt, feet: [0, 0, 2 * t], up: [0, 1, 0], forward: [0, 0, 1],
  travel: { kind: 'run', progress: t / 10, distance: 2 * t, speed: 2, ahead: [[0, 0, 20]], nextKind: null, nextUp: null, holds: [] },
  states: {}, act: null,
});

const pose = (rig) => {
  const out = [];
  rig.object.updateMatrixWorld(true);
  rig.object.traverse((o) => {
    if (o.isMesh) out.push(...o.matrixWorld.elements.map((v) => Math.round(v * 1e6) / 1e6));
  });
  return out;
};

test('two pages at 60 and 7 frames a second, one of them missing 0.4 s, show the same step at the same moment', () => {
  const a = createPuppet(env);
  const b = createPuppet(env);
  let ta = 0;
  let tb = 0;
  const end = 3;
  while (ta < end - 1e-9) {
    const dt = Math.min(1 / 60, end - ta);
    ta += dt;
    a.update(frame(ta, dt));
  }
  while (tb < end - 1e-9) {
    // a page that drew nothing for 0.4 s (a busy tab) comes back with a long frame
    const dt = Math.abs(tb - 1) < 1e-9 ? 0.4 : Math.min(1 / 7, end - tb);
    tb += dt;
    b.update(frame(tb, dt));
  }
  assert.deepEqual(pose(a), pose(b));
  a.dispose();
  b.dispose();
});
