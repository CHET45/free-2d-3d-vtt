// What the camera turns about, holds in a pan, zooms and flies to: the first surface a ray meets that `accept` takes.
// The raycaster is shared (engine/app.ts): the pick sets the layers it asks for itself on every call, so it never
// inherits the mask the last caller left (the floor probe asks layer 0 only; a click also a shown ceiling).

import type * as THREE from 'three';
import type { SurfacePick } from './camera.ts';

export function surfacePick(
  raycaster: THREE.Raycaster,
  targets: THREE.Object3D[],
  layers: () => void,
  accept: (hit: THREE.Intersection) => boolean,
): SurfacePick {
  return (ray) => {
    layers();
    raycaster.set(ray.origin, ray.direction);
    const hit = raycaster.intersectObjects(targets, true).find(accept);
    return hit ? hit.point.clone() : null;
  };
}
