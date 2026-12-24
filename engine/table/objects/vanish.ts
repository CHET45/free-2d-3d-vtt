// How a thing brought out comes and goes: the glow over it while it grows, and its last moment on this page after it
// left the table, shrinking into a flash or into a small painting.

import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import { inkSurface } from '../../fx/code/ink-portal.ts';
import type { ModelSlot } from './models.ts';
import { disposeShape } from './shapes.ts';
import { GLOW_COLOR, STASH_VANISH_MS, stashVanishOf, VANISH_MS, vanishOf } from './traits/jjk/appear.ts';
import type { ShapeMesh } from './types.ts';

export interface Glow { group: THREE.Group; mat: THREE.MeshBasicMaterial }

/**
 * A dismissed thing of «Созидание» dissolving where it stood: its group, the geometry it owns now, its glow; a thing put
 * back into a stash goes into a small ink painting at its middle instead (`portal`).
 */
export interface Vanishing {
  group: THREE.Object3D; meshes: ShapeMesh[]; glow: Glow | null; t0: number; portal: ReturnType<typeof inkSurface> | null;
  /** The model of a thing that goes into a stash's painting; it is given back at the end. */
  slot: ModelSlot | null;
}

/** The glow's own material: additive light over the thing's faces, drawn in front of them without a fight for depth. */
const glowMaterial = (color: number) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
});

export const glowOver = (meshes: readonly ShapeMesh[], color = GLOW_COLOR): Glow => {
  const mat = glowMaterial(color);
  const group = new THREE.Group();
  group.name = 'object-glow';
  for (const m of meshes) {
    const mesh = new THREE.Mesh(m.geometry, mat);
    mesh.renderOrder = 3;
    group.add(mesh);
  }
  return { group, mat };
};

export function dropGlow(glow: Glow): void {
  glow.group.removeFromParent();
  glow.mat.dispose();
}

/** The painting a thing goes into: a little wider than the thing, at its middle. */
export function portalFor(id: Id, box: THREE.Box3): NonNullable<Vanishing['portal']> {
  const size = box.getSize(new THREE.Vector3());
  const side = Math.min(1.5, Math.max(0.35, Math.max(size.x, size.y, size.z) * 1.3));
  const portal = inkSurface({ ink: '#151515', wash: '#8c8c8c', aspect: 1, seed: (id.charCodeAt(0) % 10) + 0.5 });
  portal.mesh.scale.set(side, side, 1);
  box.getCenter(portal.mesh.position);
  return portal;
}

export interface Vanishings {
  add(v: Omit<Vanishing, 't0'>): void;
  /** One frame of every dissolve; true while any runs. The paintings turn to `camera`. */
  tick(camera: THREE.Camera): boolean;
  clear(): void;
}

/** `dropModel`: gives the model of a thing back. */
export function createVanishings(dropModel: (slot: ModelSlot) => void): Vanishings {
  /** Things dismissed on this page that still dissolve; the layer asks for frames while there are any. */
  const vanishing: Vanishing[] = [];
  const drop = (v: Vanishing) => {
    if (v.slot) dropModel(v.slot);
    else v.group.removeFromParent();
    v.glow?.mat.dispose();
    disposeShape(v.meshes);
    if (v.portal) {
      v.portal.mesh.removeFromParent();
      v.portal.material.dispose();
      v.portal.geometry.dispose();
    }
  };
  return {
    add: (v) => void vanishing.push({ ...v, t0: performance.now() }),
    tick(camera) {
      if (vanishing.length === 0) return false;
      const now = performance.now();
      for (const v of [...vanishing]) {
        const t = (now - v.t0) / (v.portal ? STASH_VANISH_MS : VANISH_MS);
        if (t >= 1) {
          drop(v);
          vanishing.splice(vanishing.indexOf(v), 1);
          continue;
        }
        const k = v.portal ? { ...stashVanishOf(t), glow: 0.5 * stashVanishOf(t).open } : { ...vanishOf(t), open: 0 };
        const base = v.group.userData.baseScale as number | undefined ?? v.group.scale.x;
        v.group.userData.baseScale = base;
        v.group.scale.setScalar(base * k.scale);
        if (v.glow) v.glow.mat.opacity = k.glow;
        if (v.portal) {
          v.portal.uniforms.uOpen.value = k.open;
          v.portal.uniforms.uTime.value = t;
          v.portal.mesh.visible = k.open > 0.001;
          v.portal.mesh.quaternion.copy(camera.quaternion);
        }
      }
      return true;
    },
    clear() {
      for (const v of vanishing.splice(0)) drop(v);
    },
  };
}
