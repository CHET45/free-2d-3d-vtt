// The model of a level as its file has it: its nodes, its meshes and the places they come to stand in.

import * as THREE from 'three';
import type { Placed } from '../../shared/level.ts';
import type { Part } from './cut.ts';

/** The name of a node in the stored model (shared/level-file.ts). */
export const NODE = /^n(\d+)$/;

/** Turns, scales and shifts the model to where it stands in the world. */
export const levelMatrix = ({ turn, shift }: Placed, scale: number): THREE.Matrix4 =>
  new THREE.Matrix4().makeRotationY(turn).scale(new THREE.Vector3(scale, scale, scale)).setPosition(...shift);

/** What `tipped` of shared/level.ts does to a point. */
export const tipMatrix = (times: number): THREE.Matrix4 => {
  const m = new THREE.Matrix4();
  const quarter = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
  for (let n = ((times % 4) + 4) % 4; n > 0; n--) m.premultiply(quarter);
  return m;
};

/** The meshes of a model and where they stand in the world, each called as the part of the file it is of. */
export function partsOf(model: THREE.Object3D, world: THREE.Matrix4): Part[] {
  const out: Part[] = [];
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.geometry.attributes.position) return;
    let part: THREE.Object3D | null = o;
    while (part !== null && !NODE.test(part.name)) part = part.parent;
    if (part !== null) o.name = part.name;
    out.push({ mesh: o, matrix: world.clone().multiply(o.matrixWorld) });
  });
  return out;
}
