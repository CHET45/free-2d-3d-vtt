import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBase } from './chrome.ts';

test('the facing notch joins the disc without two coplanar top faces', () => {
  const base = createBase();
  base.mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0.02, 1, 0.29), new THREE.Vector3(0, -1, 0));
  assert.equal(ray.intersectObject(base.mesh).length, 1, 'one top surface where the notch meets the round disc');
  base.dispose();
});
