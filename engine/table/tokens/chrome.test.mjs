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

test('every figurine stands in a soft dark spot of its own size; a ghost has none, and nobody points at it', () => {
  const base = createBase();
  base.set('#ffffff', 0.6, false);
  base.mesh.updateMatrixWorld(true);
  const spot = base.mesh.getObjectByName('token-spot');
  assert.equal(spot.visible, true);
  const box = new THREE.Box3().setFromObject(spot);
  assert.ok(Math.abs(box.max.x - 1.74) < 0.01, 'grows with the base');
  assert.ok(box.min.y > 0.041 && box.min.y < 0.05, 'over what lies on the floor, under the top of the base');
  const dark = spot.geometry.getAttribute('color');
  assert.ok(dark.getW(0) > 0.4 && dark.getW(dark.count - 1) === 0, 'dark in the middle, nothing at the edge');
  const ray = new THREE.Raycaster(new THREE.Vector3(1, 1, 0), new THREE.Vector3(0, -1, 0));
  assert.equal(ray.intersectObject(base.mesh, true).length, 0);
  base.set('#ffffff', 0.6, true);
  assert.equal(spot.visible, false);
  base.dispose();
});
