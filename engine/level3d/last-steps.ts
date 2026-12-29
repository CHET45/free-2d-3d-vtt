// The last steps of the stairs from one storey of a level up to the next. A model is cut where the next floor begins, at
// its underside (cut.ts), and the steps that lie in its thickness go with it: from below the stairs would end short of
// the floor they lead to. Those steps are drawn with the lower storey as well.

import * as THREE from 'three';
import { climbSteps, EACH, STEP, TOUCH } from './climb.ts';
import { pause, pieceOf, shapeOf, turned } from './cut.ts';
import type { Part } from './cut.ts';
import type { Triangles } from './raster.ts';

/** How deep a step may be over the last one found, level with the floor it comes to, metres. */
const TREAD = 0.4;
/** Surfaces this near to a height lie on it, metres. */
const SEAM = 0.02;
/**
 * @param triangles the whole level, @param over what is cut off with the next storey, both in the world
 * @param w @param d the sides of the level, metres
 * @param floor the height of the next floor
 * @returns what of `over` is stairs; null: nothing
 */
export function* lastSteps(triangles: Triangles, over: readonly Part[], { w, d, floor }: { w: number; d: number; floor: number }): Generator<void, THREE.Group | null, void> {
  const climb = yield* climbSteps(triangles, { x: 0, z: 0, w, d }, floor);
  if (!climb) return null;
  const { x: x0, z: z0, cell, nx, nz, spans } = climb;
  const near = new Uint8Array(nx * nz);
  const reach = Math.ceil(TREAD / cell);
  let any = false;
  for (let p = 0; p < near.length; p++) {
    if (spans[p * EACH + 1] < floor - STEP - TOUCH) continue;
    any = true;
    const [i, k] = [p % nx, Math.floor(p / nx)];
    for (let b = Math.max(0, k - reach); b <= Math.min(nz - 1, k + reach); b++) near.fill(1, b * nx + Math.max(0, i - reach), b * nx + Math.min(nx - 1, i + reach) + 1);
  }
  if (!any) return null;
  const group = new THREE.Group();
  for (const part of over) {
    const { points, corners, mirrored } = yield* shapeOf(part);
    const isStep = (i: number): boolean => {
      const [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]];
      const [a, b] = [Math.floor((x - x0) / cell), Math.floor((z - z0) / cell)];
      return y <= floor + SEAM && a >= 0 && b >= 0 && a < nx && b < nz && near[b * nx + a] === 1;
    };
    const own: number[] = [];
    for (let i = 0; i + 2 < corners.length; i += 3) {
      if (isStep(corners[i]) && isStep(corners[i + 1]) && isStep(corners[i + 2])) own.push(corners[i], corners[i + 1], corners[i + 2]);
      if (pause(i / 3)) yield;
    }
    // a mirrored part is turned right when it is drawn
    if (own.length > 0) group.add(yield* pieceOf(part, [], mirrored ? turned(own) : Uint32Array.from(own)));
    yield;
  }
  return group.children.length > 0 ? group : null;
}
