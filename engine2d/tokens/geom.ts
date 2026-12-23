// The geometry of figurines on a 2D map, pure: how many cells a figurine covers, where a dragged one lands on the
// grid, which one is under the pointer, and the distance read-out of a move.

import type { MapGrid } from '../../shared/map2d.ts';
import { metresToFeet } from '../../shared/units.ts';
import { locale, t } from '../../shared/i18n.ts';

/** The share of its cells a figurine's disc fills across. */
export const DISC_FILL = 0.86;
/** Figurines up to this look scale cover one cell; past it, a side of round(scale) cells (2 × 2 and up). */
const ONE_CELL = 1.5;
/** The most cells a side covers. */
const MAX_CELLS = 6;

/** Cells along a side: 1 for a person; a large figurine (look.scale 1.5 and up) takes 2 × 2, 3 × 3… */
export function cellsOf(scale: number | undefined): number {
  const s = typeof scale === 'number' && Number.isFinite(scale) ? scale : 1;
  return s < ONE_CELL ? 1 : Math.min(MAX_CELLS, Math.round(s));
}

/** The disc's radius on the map, metres. */
export function discRadius(cells: number, step: number): number {
  return (cells * step * DISC_FILL) / 2;
}

/**
 * Where a figurine of `cells` cells lands: the middle of a cell for an odd side, a crossing of the lines for an even
 * side, the nearest such point; kept inside the map (`w` × `h` metres).
 */
export function snapPoint(x: number, z: number, grid: Pick<MapGrid, 'step' | 'offset'>, cells: number, w: number, h: number): [number, number] {
  const { step, offset } = grid;
  const half = cells % 2 === 1 ? step / 2 : 0;
  // the nearest point of its kind inside the map: by the edge, the middle of the last cell, not the edge itself
  const snap = (v: number, off: number, side: number): number => {
    const at = (n: number): number => off + half + n * step;
    const lo = Math.ceil((0 - off - half) / step - 1e-9);
    const hi = Math.floor((side - off - half) / step + 1e-9);
    const k = Math.round((v - off - half) / step);
    // a map narrower than one cell: the old clamp
    return lo > hi ? clamp(at(k), 0, side) : at(clamp(k, lo, hi));
  };
  return [snap(x, offset[0], w), snap(z, offset[1], h)];
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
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

/** The read-out of a move: «4,5 м · 15 фт · 3 кл.», the cells by the longer side (diagonals count as one, 5e's rule). */
export function moveLabel(dx: number, dz: number, step: number): string {
  const m = Math.hypot(dx, dz);
  const ft = Math.round(metresToFeet(m));
  const cells = Math.max(Math.round(Math.abs(dx) / step), Math.round(Math.abs(dz) / step));
  const metres = (Math.round(m * 10) / 10).toLocaleString(locale());
  return t`${metres} м · ${ft} фт · ${cells} кл.`;
}

/** The facing of a figurine on the map: 0 looks down the picture (+z), as on the 3D floor; the angle of (dx, dz). */
export function facingOf(dx: number, dz: number, fallback: number): number {
  return Math.hypot(dx, dz) < 1e-6 ? fallback : Math.atan2(dx, dz);
}
