// The camera's pick sets the ray layers it needs itself: the app's one raycaster is shared with the floor probe, which
// leaves only layer 0 on (a ceiling is no floor), and with the clicks, which turn the ceiling layer on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { surfacePick } from './surface-pick.ts';

const CEILING = 5;

function world() {
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2));
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(20, 20).rotateX(Math.PI / 2));
  ceiling.position.y = 3;
  ceiling.layers.set(CEILING);
  const g = new THREE.Group().add(floor, ceiling);
  g.updateMatrixWorld(true);
  return g;
}
const up = new THREE.Ray(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(0, 1, 0));
const down = new THREE.Ray(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(0, -1, 0));

test('the pick meets a shown ceiling whatever layers the last caller of the shared raycaster left', () => {
  const raycaster = new THREE.Raycaster();
  const layers = () => {
    raycaster.layers.set(0);
    raycaster.layers.enable(CEILING);
  };
  const pick = surfacePick(raycaster, [world()], layers, () => true);
  raycaster.layers.set(0); // as the floor probe leaves it
  assert.equal(pick(up)?.y, 3, 'the ceiling is a point to turn about');
  assert.equal(pick(down)?.y, 0);
});

test('the pick skips what its filter refuses and returns null when nothing is met', () => {
  const raycaster = new THREE.Raycaster();
  const pick = surfacePick(raycaster, [world()], () => raycaster.layers.set(0), (h) => h.point.y > 1);
  assert.equal(pick(down), null);
  assert.equal(pick(up), null, 'the ceiling layer was not asked for');
});
