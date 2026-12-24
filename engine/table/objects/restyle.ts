// A look put on the meshes of a thing: worn, hidden from the players, without a shadow. Copies of the materials take it,
// so the shared ones stay as they are, and all of it can be put back.

import * as THREE from 'three';
import { GHOST_OPACITY, WEAR_DARK } from './batch.ts';

/** Meshes given copies of their materials for a look, and what to put back. */
export interface Restyle {
  originals: Map<THREE.Mesh, { material: THREE.Material | THREE.Material[]; cast: boolean }>;
  clones: THREE.Material[];
}

/** Puts the materials and shadows of a look back and frees its copies. */
export function unstyle(r: Restyle): void {
  for (const [mesh, was] of r.originals) {
    mesh.material = was.material;
    mesh.castShadow = was.cast;
  }
  r.originals.clear();
  for (const m of r.clones) m.dispose();
  r.clones = [];
}

/** The wear and hidden looks on every mesh under `roots`, on copies of the materials so shared ones stay as they are. */
export function restyle(r: Restyle, roots: ReadonlyArray<THREE.Object3D | null>, ghost: boolean, wear: 0 | 1 | 2, noShadow: boolean): void {
  unstyle(r);
  const dark = WEAR_DARK[wear];
  const copies = new Map<THREE.Material, THREE.Material>();
  const one = (m: THREE.Material): THREE.Material => {
    let c = copies.get(m);
    if (c) return c;
    c = m.clone();
    const colored = c as THREE.Material & { color?: THREE.Color };
    if (colored.color instanceof THREE.Color) colored.color.multiplyScalar(dark);
    if (ghost) {
      c.transparent = true;
      c.opacity = GHOST_OPACITY;
      c.depthWrite = false;
    }
    copies.set(m, c);
    r.clones.push(c);
    return c;
  };
  for (const root of roots) {
    root?.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      r.originals.set(obj, { material: obj.material, cast: obj.castShadow });
      if (wear > 0 || ghost) obj.material = Array.isArray(obj.material) ? obj.material.map(one) : one(obj.material);
      if (noShadow || ghost) obj.castShadow = false;
    });
  }
}
