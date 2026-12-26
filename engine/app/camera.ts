// The camera of a scene and the boxes it is kept in, taken from what the scene's file declares.

import * as THREE from 'three';
import { CEILING_LAYER } from '../ceiling.ts';
import type { BuiltScene, SceneDef, Vec3, ViewDef } from '../scene.ts';
import { setupCamera, type CameraRig, type CameraView } from '../world/camera.ts';

const boxOf = (b: { min: Vec3; max: Vec3 }): THREE.Box3 => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max));

export const toView = (v: Pick<ViewDef, 'position' | 'target' | 'holds'>): CameraView => ({
  position: new THREE.Vector3(...v.position), target: new THREE.Vector3(...v.target), ...(v.holds ? { holds: boxOf(v.holds) } : {}),
});

/** What is built (levels, scenery, roof), inside the scene's declared bounds when it has them: where shadows fall. */
export function builtBounds(built: Pick<BuiltScene, 'levels' | 'scenery' | 'roof' | 'origin'>, def: Pick<SceneDef, 'bounds'>): THREE.Box3 {
  const box = new THREE.Box3();
  for (const l of built.levels) box.expandByObject(l.group);
  box.expandByObject(built.scenery);
  box.expandByObject(built.roof);
  if (def.bounds) {
    const declared = boxOf(def.bounds);
    if (box.isEmpty()) return declared;
    box.intersect(declared);
  }
  if (box.isEmpty()) box.setFromCenterAndSize(built.origin, new THREE.Vector3(60, 20, 60));
  return box;
}

/** The camera at the scene's first view. `bounds`: the box its target stays in; it may grow while the page runs. */
export function createCamera(canvas: HTMLCanvasElement, def: SceneDef): { rig: CameraRig; bounds: THREE.Box3 } {
  const bounds = def.bounds ? boxOf(def.bounds) : new THREE.Box3(new THREE.Vector3(-60, -1, -60), new THREE.Vector3(60, 30, 60));
  const rig = setupCamera(canvas, toView(def.views[0]), bounds, { room: def.cameraBox ? boxOf(def.cameraBox) : undefined });
  // the ceilings of b.ceiling live on a layer of their own, which rays skip unless they ask (engine/ceiling.ts)
  rig.camera.layers.enable(CEILING_LAYER);
  return { rig, bounds };
}
