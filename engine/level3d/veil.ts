// What a floor of a level hides from the camera, for what is drawn over the scene: the plate of a figurine a storey below
// would show through the model.

import * as THREE from 'three';

/** A floor is felt out in places this wide, metres, each once. */
const CELL = 0.25;
/** The floor of a storey lies so near to its height, metres: under a hole the ray meets a step or the floor below. */
const NEAR = 0.3;

type Point = { x: number; y: number; z: number };

/**
 * Whether one of the upper floors shown stands between the eye and a point. `floors`: the heights of the storeys, the
 * lowest first; `ground`: the first thing to stand on under a point; none of them moves.
 */
export function veilOf(floors: readonly number[], ground: (p: THREE.Vector3) => { y: number } | null): (p: Point, eye: Point, shown: number) => boolean {
  const known = new Map<string, boolean>();
  const spot = new THREE.Vector3();
  const floorAt = (i: number, x: number, z: number): boolean => {
    const [cx, cz] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    const key = `${i}:${cx}:${cz}`;
    let is = known.get(key);
    if (is === undefined) {
      const met = ground(spot.set((cx + 0.5) * CELL, floors[i] + NEAR, (cz + 0.5) * CELL));
      known.set(key, is = met !== null && met.y >= floors[i] - NEAR);
    }
    return is;
  };
  return (p, eye, shown) => {
    for (let i = shown; i > 0 && floors[i] > p.y; i--) {
      if (eye.y <= floors[i]) continue;
      const k = (floors[i] - p.y) / (eye.y - p.y);
      if (floorAt(i, p.x + (eye.x - p.x) * k, p.z + (eye.z - p.z) * k)) return true;
    }
    return false;
  };
}
