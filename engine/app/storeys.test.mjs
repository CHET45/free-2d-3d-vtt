// The storey looked at, on a stand-in of the running scene: which levels are drawn and where the camera goes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createStoreys } from './storeys.ts';

test('the storeys over the one looked at are not drawn, and the look goes along as it is', () => {
  const flights = [];
  const state = { 'level:mid': true, 'level:top': true };
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(6, 10, 12);
  let locked = false;
  const storeys = createStoreys({
    built: { levels: [['ground', 0.2], ['mid', 3.2], ['top', 6.2]].map(([id, y]) => ({ def: { id, name: id, y }, group: new THREE.Group() })) },
    rig: { camera, controls: { target: new THREE.Vector3(6, 0, 4) }, isLocked: () => locked, flyTo: (v) => flights.push([v.position.y, v.target.y]) },
    reducedMotion: true, state, bounds: new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(12, 8, 8)),
    levels: { apply() {}, lead() {} }, switches: { tell() {} },
  });
  storeys.show(0);
  assert.deepEqual(state, { 'level:mid': false, 'level:top': false });
  storeys.show(1);
  assert.deepEqual(state, { 'level:mid': true, 'level:top': false });
  locked = true;
  storeys.show(2);
  assert.deepEqual(state, { 'level:mid': true, 'level:top': true });
  assert.deepEqual(flights.map((f) => f.map((y) => Math.round(y * 10) / 10)), [[13, 3]], 'and a held camera stays');
});
