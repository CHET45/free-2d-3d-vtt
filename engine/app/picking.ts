// What a point of the page meets on the running scene: the rays of engine/surfaces.ts over the levels and the scenery,
// and the camera, which rides over the same floors and turns about the same surfaces.

import * as THREE from 'three';
import { standableTop } from '../ceiling.ts';
import type { BuiltScene } from '../scene.ts';
import type { ScenePieces } from '../scene-pieces.ts';
import { createSurfaces, type Surfaces } from '../surfaces.ts';
import type { CameraRig } from '../world/camera.ts';
import { surfacePick } from '../world/surface-pick.ts';

export interface PickingHost {
  rig: CameraRig;
  canvas: HTMLCanvasElement;
  built: BuiltScene;
  pieces: ScenePieces;
  /** What can be stood on: the levels and the scenery. */
  standOn: THREE.Object3D[];
}

export interface Picking {
  surfaces: Surfaces;
  /** Other levels in the scene: the rays and the camera's floor follow. */
  restand(list: readonly THREE.Object3D[]): void;
}

/** What of the scene can be stood on. */
export const standables = (built: Pick<BuiltScene, 'levels' | 'scenery'>): THREE.Object3D[] => [...built.levels.map((l) => l.group), built.scenery];

/** Where figurines enter the scene: `b.spawn(...)`, else `fallback`, dropped onto the floor. */
export function entranceOf(built: Pick<BuiltScene, 'home' | 'skip'>, standOn: THREE.Object3D[], fallback: THREE.Vector3): THREE.Vector3 {
  const spawn = (built.home ?? fallback).clone();
  spawn.y += 3;
  // a fresh raycaster asks layer 0 alone: a ceiling over the spawn is no floor
  const below = new THREE.Raycaster(spawn, new THREE.Vector3(0, -1, 0)).intersectObjects(standOn, true)
    .find((hit) => !built.skip.includes(hit.object));
  spawn.y = below ? below.point.y : spawn.y - 3;
  return spawn;
}

export function createPicking({ rig, canvas, built, pieces, standOn }: PickingHost): Picking {
  const surfaces = createSurfaces({ camera: rig.camera, canvas, standOn, built, pieces });
  const refloor = (): void => rig.setFloor(surfaces.floorUnder, standableTop(standOn));
  refloor();
  // What the camera turns about, holds in a pan, zooms and flies to: the first drawn surface under the pointer, as a
  // click on the scene finds it, a shown ceiling included (it may be turned about; it is still no floor). One look
  // per gesture start or wheel burst (camera.ts), never per frame
  rig.setPick(surfacePick(surfaces.raycaster, standOn, () => surfaces.rayLayers(true), surfaces.accept));
  return {
    surfaces,
    restand(list) {
      standOn.splice(0, standOn.length, ...list);
      refloor();
    },
  };
}
