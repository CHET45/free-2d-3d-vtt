// The geometry of figurines on a 2D map, pure: how many cells a figurine covers, where a dragged one lands on the
// grid, which one is under the pointer, and the distance read-out of a move.

import { measureNow } from '../../engine/settings/measure.ts';
import { cellsText, wayMetres, wayOf } from '../../shared/diagonal.ts';
import { formatDistance } from '../../shared/units.ts';
import type { RingWay } from '../../engine/table/state/stride.ts';
import { t } from '../../shared/i18n.ts';
import { GAP_OVER, GAP_UNDER } from './sides.ts';

export { cellsOf, clamp, freeSpot, snapPoint } from '../../shared/map-cells.ts';

/** The share of its cells a figurine's disc fills across. */
export const DISC_FILL = 0.86;

/** The disc's radius on the map, metres. */
export function discRadius(cells: number, step: number): number {
  return (cells * step * DISC_FILL) / 2;
}

/** What stands over the map at the top of the screen, CSS pixels: the bar of the round with the order of turns. */
export interface Over { left: number; right: number; bottom: number }

/** A plate in full is about this big: it is asked for before the plate is drawn. CSS pixels. */
const PLATE = { half: 48, h: 40 };

/** Where the plate of a chosen figurine goes: over its disc, or under it when the bar at the top would cover it there. `sy`: the middle of the disc, `r` its radius on the screen; `under`: it stands under it as it is (./sides.ts). */
export function platePlace(sx: number, sy: number, r: number, over: Over | null, under = false): { y: number; under: boolean } {
  const y = sy - r - GAP_OVER;
  const hidden = over !== null && y - PLATE.h < over.bottom && sx + PLATE.half > over.left && sx - PLATE.half < over.right;
  // the point of the disc that shows where it looks may face down
  return under || (hidden && sy + r > over.bottom) ? { y: sy + r + GAP_UNDER, under: true } : { y, under: false };
}

export interface Pickable {
  id: string;
  x: number;
  z: number;
  /** Metres. */
  r: number;
}

/**
 * The figurine under a map point: the one drawn last (the end of the list) among those it touches; a point that touches
 * none takes the nearest rim within `slack`; null for none.
 */
export function pickAt<T extends Pickable>(list: readonly T[], x: number, z: number, slack = 0): T | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i];
    if (Math.hypot(x - t.x, z - t.z) <= t.r) return t;
  }
  let near: T | null = null;
  let best = slack;
  for (const t of list) {
    const off = Math.hypot(x - t.x, z - t.z) - t.r;
    if (off > best) continue;
    best = off;
    near = t;
  }
  return near;
}

/** The read-out of a move: «4,5 м (15 фт) · 3 кл.», by the campaign's rule of diagonals. `way`: the same move as the ring of speed counts it. */
export function moveLabel(dx: number, dz: number, step: number, rule = measureNow().rule, way: RingWay | null = null): string {
  const m = way?.m ?? wayMetres(wayOf(dx, dz), { rule, step });
  return t`${formatDistance(m, ...(way ? [way.mark] : []))} · ${cellsText(m, step)} кл.`;
}

/** The facing of a figurine on the map: 0 looks down the picture (+z), as on the 3D floor; the angle of (dx, dz). */
export function facingOf(dx: number, dz: number, fallback: number): number {
  return Math.hypot(dx, dz) < 1e-6 ? fallback : Math.atan2(dx, dz);
}
