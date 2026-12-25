// engine/ceiling.ts
// A ceiling seen from below, apart from the roof (`b.ceiling(level)`): hidden while the camera is above it, outside every
// footprint of its level or looking level or down. Under a roof and looking up steeper than 10°, same-level roofs
// above the camera fade in over 0.3 s to their original opacity with whatever hangs under them (trusses, ducts). The cutaway and the view `closed` keep driving the roof alone.
//
// A ceiling never casts a shadow (the sun would put every room in its shade), so showing or fading it is a redraw over
// the cached shadow map. It is no floor: its meshes live on CEILING_LAYER alone, so the rays of the camera's floor,
// `groundBelow`, `pickGround` and the spawn skip it before any triangle test; only `pickPoint` and `pickFace` ask for
// it while one shows (app/picking.ts). A figurine on it is a token like any other and is drawn whether the ceiling shows or not.

import * as THREE from 'three';
import type { FrameHooks } from './loop.ts';

export const CEILING = {
  /** Opacity of a ceiling seen from below, of what its materials had. */
  OPACITY: 1,
  /** Length of the fade, either way, seconds. */
  FADE_S: 0.3,
  /** How steeply above the horizon the camera must look, degrees. */
  MIN_DEG: 10,
} as const;

/**
 * The layer a ceiling's meshes are on, and only on: the table camera draws it, a raycaster skips it unless asked.
 * Not 0 (everything else) and not 1 (the places a player's page hides, engine/gm/define.ts).
 */
export const CEILING_LAYER = 5;

/** The userData key that marks a mesh of a ceiling. */
const MARK = 'ceiling';

/** One ceiling of the scene: what `finish` of the builder made of one `b.ceiling` call. */
export interface Ceiling {
  level: string;
  /** Child of the level's group: hides with the level. */
  group: THREE.Group;
  /** World box as built; empty when nothing was put in it. */
  box: THREE.Box3;
  /** World height of its top: the camera must be lower to see it. */
  top: number;
  /** Opacity now, 0 to OPACITY: a fraction of what each material had. */
  alpha: number;
  /** The ceiling's own copies of its materials, with the opacity and the alpha test each had. */
  materials: Array<{ material: THREE.Material; base: number; test: number; transparent: boolean; depthWrite: boolean }>;
}

/** The opacity a ceiling heads for: `inside` includes a same-level neighbour of the roof over the camera. */
export function ceilingAim(o: { shown: boolean; inside: boolean; looksUp: boolean }): number {
  return o.shown && o.inside && o.looksUp ? CEILING.OPACITY : 0;
}

/** One step of the fade from `alpha` towards `aim`: OPACITY in FADE_S seconds, never past the aim; `instant` jumps. */
export function fadeStep(alpha: number, aim: number, dt: number, instant = false): number {
  if (instant) return aim;
  const step = (CEILING.OPACITY / CEILING.FADE_S) * dt;
  const next = alpha < aim ? alpha + step : alpha - step;
  // a hair short of the aim is the aim: sums of frame steps never land on it exactly
  return Math.abs(aim - alpha) <= step + 1e-9 ? aim : next;
}

/** The point (x, z) lies under the box seen from above. */
export function overFootprint(x: number, z: number, box: THREE.Box3): boolean {
  return !box.isEmpty() && x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z;
}

/** A mesh of a ceiling: no floor for the camera or a figurine. */
export function isCeiling(o: THREE.Object3D): boolean {
  return o.userData[MARK] === true;
}

/**
 * Readies a built ceiling: its meshes cast no shadow and draw before other see-through things, its materials become its
 * own fading copies, and it starts hidden. Call once, after everything is in its group.
 */
export function prepareCeiling(level: string, group: THREE.Group): Ceiling {
  const copies = new Map<THREE.Material, THREE.Material>();
  const materials: Ceiling['materials'] = [];
  const own = (m: THREE.Material): THREE.Material => {
    let c = copies.get(m);
    if (!c) {
      c = m.clone();
      c.transparent = true;
      c.depthWrite = false;
      materials.push({ material: c, base: m.opacity, test: m.alphaTest, transparent: m.transparent, depthWrite: m.depthWrite });
      c.opacity = 0;
      copies.set(m, c);
    }
    return c;
  };
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.renderOrder = -1;
    mesh.layers.set(CEILING_LAYER);
    mesh.userData[MARK] = true;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
  });
  group.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(group);
  group.visible = false;
  return { level, group, box, top: box.isEmpty() ? -Infinity : box.max.y, alpha: 0, materials };
}

/**
 * During a fade, blend without writing depth and scale alpha tests so solid texels survive. At full opacity restore
 * the source material's render behaviour: a solid roof writes opaque depth, glass keeps its original transparency.
 */
export function setCeilingAlpha(c: Ceiling, alpha: number): void {
  c.alpha = alpha;
  for (const { material, base, test, transparent, depthWrite } of c.materials) {
    material.opacity = base * alpha;
    if (test > 0) material.alphaTest = alpha > 0 ? test * alpha : test;
    const fading = alpha < CEILING.OPACITY;
    const blend = fading || transparent;
    if (material.transparent !== blend) {
      material.transparent = blend;
      material.needsUpdate = true;
    }
    material.depthWrite = fading ? false : depthWrite;
  }
  c.group.visible = alpha > 0;
}

export interface CeilingHost {
  /** The camera's world position. */
  camera(): { x: number; y: number; z: number };
  /** The camera is below `top` (world) and looks up steeper than `minDeg`: `rig.looksUpUnder`. */
  looksUpUnder(top: number, minDeg: number): boolean;
  /** Fades jump. */
  reducedMotion?: boolean;
}

/**
 * The world height of the top of every mesh under these objects but a ceiling's: how high a floor can be (the camera
 * stops looking for one above it). -Infinity when there is none.
 */
export function standableTop(objects: readonly THREE.Object3D[]): number {
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  for (const o of objects) {
    o.updateWorldMatrix(true, true);
    o.traverse((x) => {
      const mesh = x as THREE.Mesh;
      if (!mesh.isMesh || isCeiling(mesh)) return;
      const inst = mesh as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        inst.computeBoundingBox();
        part.copy(inst.boundingBox!);
      } else {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        part.copy(mesh.geometry.boundingBox!);
      }
      box.union(part.applyMatrix4(mesh.matrixWorld));
    });
  }
  return box.isEmpty() ? -Infinity : box.max.y;
}

/** Drawn: the object and every parent are visible (a hidden level hides its ceiling). */
function shownParents(o: THREE.Object3D): boolean {
  for (let p = o.parent; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * The frame hook of the scene's ceilings: each frame every ceiling heads for its aim; `tick` is true only while one
 * fades, so an idle page draws nothing. `shadows: false`: ceilings cast none.
 */
export function attachCeilings(ceilings: readonly Ceiling[], host: CeilingHost): FrameHooks {
  const live = ceilings.filter((c) => !c.box.isEmpty());
  return {
    shadows: false,
    tick(dt) {
      if (live.length === 0) return false;
      const cam = host.camera();
      // A ceiling outside its own footprint may show only when the camera is under a roof of the same shown level.
      // Test each target's height separately: a low neighbour must never show from above under a taller roof.
      const under = new Set(live.filter((c) => shownParents(c.group) && overFootprint(cam.x, cam.z, c.box)
        && host.looksUpUnder(c.top, CEILING.MIN_DEG)).map((c) => c.level));
      let changed = false;
      for (const c of live) {
        const shown = shownParents(c.group);
        const inside = under.has(c.level);
        const aim = ceilingAim({ shown, inside, looksUp: inside && host.looksUpUnder(c.top, CEILING.MIN_DEG) });
        if (c.alpha === aim) continue;
        // a ceiling of a hidden level is not drawn: no fade out to watch
        setCeilingAlpha(c, shown ? fadeStep(c.alpha, aim, dt, host.reducedMotion === true) : 0);
        changed = true;
      }
      return changed;
    },
  };
}
