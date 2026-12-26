// engine/scenery-cells.ts
// The scenery's static (`b.scenery`: the wood round a field, the halls behind it, the hills) merged per cell of a ground
// grid instead of into one mesh per material, so three's frustum culling leaves out the cells behind the camera, and at
// the lowest detail (settings/quality.ts `sceneryReach`, «Минимальное») the cells past a distance are not drawn at all.
// A page on a weak device builds them (scene.ts `cells`; a video card draws the whole wood for nothing, and one batch is
// fewer draw calls); the tools in Node keep the one merged batch. Everything that reads the batch
// parts reads them as before: the pieces of the scenery lift and settle in their cell, rays test each cell's mesh, the
// scene's shadow map holds every cell, and the sight geometry takes the parts in the order of the one merged batch
// (sight.ts), so the sight file is the same bytes.
//
// A far cell hides from the camera alone, as a map part does (parts.ts): its meshes leave layer 0 for
// PART_HIDDEN_LAYER, which rays for the ground and the camera's floor still ask.

import * as THREE from 'three';
import type { StaticBatch } from './core/kit.ts';
import { drain } from './core/steps.ts';
import { PART_HIDDEN_LAYER } from './parts.ts';

/** The side of a cell, metres. */
export const CELL_M = 40;
/** A scenery of fewer triangles stays one batch: its draw calls are not worth cutting into. */
export const CELLS_MIN_TRIANGLES = 40_000;
/** The userData mark of the group that holds the cells (sight.ts reads the parts under it in the batch's order). */
export const CELLS_KEY = 'sceneryCells';

/** The cell of a box in the batch's frame: by the centre of its footprint. */
export function cellOf(box: THREE.Box3, size = CELL_M): string {
  const x = Math.floor((box.min.x + box.max.x) / 2 / size);
  const z = Math.floor((box.min.z + box.max.z) / 2 / size);
  return `${x},${z}`;
}

/**
 * The scenery's batch cut into cells (the batch is left empty), each built into a group named by its cell under one
 * group marked CELLS_KEY; null when the batch is too small to be worth it (it is then left as it was).
 */
export function buildCells(batch: StaticBatch, name: string, size = CELL_M): { group: THREE.Group; batches: StaticBatch[] } | null {
  return drain(cellSteps(batch, name, size));
}

/** buildCells in steps (engine/core/steps.ts). */
export function* cellSteps(batch: StaticBatch, name: string, size = CELL_M): Generator<void, { group: THREE.Group; batches: StaticBatch[] } | null, void> {
  if (batch.triangles() < CELLS_MIN_TRIANGLES) return null;
  const cells = batch.split((box) => cellOf(box, size), { keepWeld: true });
  const group = new THREE.Group();
  group.name = `${name}-cells`;
  group.userData[CELLS_KEY] = true;
  const batches: StaticBatch[] = [];
  for (const key of [...cells.keys()].sort()) {
    const cell = cells.get(key)!;
    group.add(yield* cell.steps(`${name}@${key}`));
    batches.push(cell);
  }
  return { group, batches };
}

/** Metres from a point to the nearest point of a box on the ground (x, z); 0 inside its footprint. */
export function groundDistance(box: THREE.Box3, x: number, z: number): number {
  const dx = Math.max(box.min.x - x, 0, x - box.max.x);
  const dz = Math.max(box.min.z - z, 0, z - box.max.z);
  return Math.hypot(dx, dz);
}

export interface SceneryCells {
  /** The cells drawn now, of all. */
  counts(): { shown: number; all: number };
  /**
   * Hides the cells farther than `reach` metres from the camera on the ground (null shows every cell); true when one
   * was hidden or shown.
   */
  update(camera: THREE.Vector3, reach: number | null): boolean;
}

/** The cells of the group buildCells made (or none): world boxes read once, nothing hidden until the first update. */
export function createSceneryCells(group: THREE.Object3D | null): SceneryCells {
  group?.updateMatrixWorld(true);
  const cells = (group?.children ?? []).map((g) => ({ group: g, box: new THREE.Box3().setFromObject(g), shown: true }));
  const show = (c: (typeof cells)[number], on: boolean) => {
    c.shown = on;
    c.group.traverse((o) => {
      if (on && o.layers.isEnabled(PART_HIDDEN_LAYER) && !o.layers.isEnabled(0)) {
        o.layers.enable(0);
        o.layers.disable(PART_HIDDEN_LAYER);
      } else if (!on && o.layers.isEnabled(0)) {
        o.layers.disable(0);
        o.layers.enable(PART_HIDDEN_LAYER);
      }
    });
  };
  return {
    counts: () => ({ shown: cells.filter((c) => c.shown).length, all: cells.length }),
    update(camera, reach) {
      let changed = false;
      for (const c of cells) {
        const on = reach === null || groundDistance(c.box, camera.x, camera.z) <= reach;
        if (on === c.shown) continue;
        show(c, on);
        changed = true;
      }
      return changed;
    },
  };
}
