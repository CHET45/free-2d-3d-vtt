// The floor and the screen of a 3D page for the keys: where a point is drawn, and which way the arrow up leads (away from
// the camera, by the nearest line of the grid).

import * as THREE from 'three';

const way = new THREE.Vector3();

/** Client coordinates of a world point seen by `camera` on a canvas at `rect`. */
export function screenOf(p: THREE.Vector3, rect: DOMRect, camera: THREE.Camera): [number, number] {
  const at = p.clone().project(camera);
  return [rect.left + (at.x * 0.5 + 0.5) * rect.width, rect.top + (-at.y * 0.5 + 0.5) * rect.height];
}

/** How far the camera goes level with the floor of `p` for it to be seen at (`x`, `y`); null when no floor is seen there. */
export function wayTo(p: THREE.Vector3, x: number, y: number, rect: DOMRect, camera: THREE.Camera): THREE.Vector3 | null {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2), camera);
  const under = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -p.y), new THREE.Vector3());
  return under && p.clone().sub(under);
}

/** The way the camera looks along the floor, a unit [x, z]. */
export function cameraAhead(camera: THREE.Camera): [number, number] {
  camera.getWorldDirection(way);
  // looking straight down the view has no way along the floor: the top of the screen gives it
  if (Math.hypot(way.x, way.z) < 1e-3) way.setFromMatrixColumn(camera.matrixWorld, 1);
  const len = Math.hypot(way.x, way.z);
  return len < 1e-9 ? [0, -1] : [way.x / len, way.z / len];
}

/** The way of the grid nearest to [x, z]. */
export const gridWay = ([x, z]: readonly [number, number]): [number, number] =>
  (Math.abs(x) >= Math.abs(z) ? [Math.sign(x) || 1, 0] : [0, Math.sign(z) || 1]);
