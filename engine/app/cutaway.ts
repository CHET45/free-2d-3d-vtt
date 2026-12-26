// The cutaway: the roof and the walls that face the camera are not drawn while its switch is on.

import * as THREE from 'three';
import type { BuiltScene } from '../scene.ts';

export interface CutawayHost {
  built: Pick<BuiltScene, 'roof' | 'walls'>;
  camera: THREE.Camera;
  state: Record<string, boolean>;
  /** Whether the highest level is shown, where the roof goes with it. */
  topShown?(): boolean;
}

export interface Cutaway {
  /** The roof follows the switch, and the storey under it. */
  roof(): void;
  /** The walls follow the switch and the camera. True when a wall was shown or hidden: the shadow map then needs a pass. */
  walls(): boolean;
}

export function createCutaway({ built, camera, state, topShown = () => true }: CutawayHost): Cutaway {
  const tmp = new THREE.Vector3();
  return {
    roof() {
      built.roof.visible = !state.cutaway && topShown();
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
