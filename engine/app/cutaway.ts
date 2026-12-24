// The cutaway: the roof and the walls that face the camera are not drawn while its switch is on.

import * as THREE from 'three';
import type { BuiltScene } from '../scene.ts';

export interface CutawayHost {
  built: Pick<BuiltScene, 'roof' | 'walls'>;
  camera: THREE.Camera;
  state: Record<string, boolean>;
}

export interface Cutaway {
  /** The roof follows the switch. */
  roof(): void;
  /** The walls follow the switch and the camera. True when a wall was shown or hidden: the shadow map then needs a pass. */
  walls(): boolean;
}

export function createCutaway({ built, camera, state }: CutawayHost): Cutaway {
  const tmp = new THREE.Vector3();
  return {
    roof() {
      built.roof.visible = !state.cutaway;
    },
    walls() {
      let changed = false;
      for (const w of built.walls) {
        const outside = tmp.copy(camera.position).sub(w.point).dot(w.outward) > 0;
        const visible = !state.cutaway || !outside;
        if (w.upper.visible !== visible) changed = true;
        w.upper.visible = visible;
      }
      return changed;
    },
  };
}
