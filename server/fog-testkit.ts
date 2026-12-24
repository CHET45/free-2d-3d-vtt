// Test geometry of the fog: two rooms and a doorway.

import { sceneKit } from '../shared/sight/testkit.ts';

/** Two rooms 5 × 5 m side by side along x, a wall at x 5 with a doorway at z 2..3 (`walled`: without one), walls 3 m high. */
export function twoRooms(walled = false): Float32Array {
  const k = sceneKit();
  k.box([0, -0.2, 0], [10, 0, 5], 0.5);
  k.box([-0.2, 0, 0], [0, 3, 5]);
  k.box([10, 0, 0], [10.2, 3, 5]);
  k.box([0, 0, -0.2], [10, 3, 0]);
  k.box([0, 0, 5], [10, 3, 5.2]);
  k.box([4.9, 0, 0], [5.1, 3, 2]);
  k.box([4.9, 0, 3], [5.1, 3, 5]);
  k.box([4.9, 2.2, 2], [5.1, 3, 3]);
  if (walled) k.box([4.9, 0, 2], [5.1, 2.2, 3]);
  return k.triangles();
}
