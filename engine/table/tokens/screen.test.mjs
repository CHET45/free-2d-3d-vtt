// The view after whose turn it is: still while the figurine is seen, else moved by what it lacks, never nearer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { BRING_ROOM_PX, bringShift } from '../../stage-keys.ts';
import { screenOf, wayTo } from './screen.ts';

const OPEN = { x: 0, y: 56, w: 1000, h: 600 };

test('a figurine in the open part of the stage moves nothing; one outside comes in by exactly what it lacks', () => {
  assert.deepEqual(bringShift(500, 300, OPEN, 0), [0, 0]);
  assert.deepEqual(bringShift(BRING_ROOM_PX, 56 + BRING_ROOM_PX, OPEN, 0), [0, 0]);
  assert.deepEqual(bringShift(1200, 300, OPEN, 0), [1200 - (1000 - BRING_ROOM_PX), 0]);
  assert.deepEqual(bringShift(900, 300, OPEN, 0, 200), [100, 0], 'a disc close to is seen whole');
  assert.deepEqual(bringShift(-40, 900, OPEN, 0), [-40 - BRING_ROOM_PX, 900 - (656 - BRING_ROOM_PX)]);
});

test('under the portraits of the order of turns a figurine is not seen', () => {
  assert.deepEqual(bringShift(500, 130, OPEN, 0), [0, 0]);
  assert.deepEqual(bringShift(500, 130, OPEN, 163), [0, 130 - (163 + BRING_ROOM_PX)]);
});

test('in 3D the camera goes level with the floor, and the figurine stands where it was to come', () => {
  const rect = { left: 0, top: 0, width: 1000, height: 700 };
  const camera = new THREE.PerspectiveCamera(50, 1000 / 700, 0.1, 500);
  camera.position.set(0, 12, 14);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const at = new THREE.Vector3(15, 0.5, -6);
  const go = wayTo(at, 800, 200, rect, camera);
  assert.equal(go.y, 0);
  camera.position.add(go);
  camera.updateMatrixWorld();
  assert.deepEqual(screenOf(at, rect, camera).map(Math.round), [800, 200]);
  camera.lookAt(camera.position.x, 40, -100);
  camera.updateMatrixWorld();
  assert.equal(wayTo(at, 800, 10, rect, camera), null, 'in the sky there is no floor');
});
