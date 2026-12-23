// Figurines on the grid of a flat map, whether the page draws it flat or raised: how many cells one covers and where it
// lands when a hand lets it go. Pure.

import type { MapGrid } from './map2d.ts';

/** Figurines up to this look scale cover one cell; past it, a side of round(scale) cells (2 × 2 and up). */
const ONE_CELL = 1.5;
/** The most cells a side covers. */
const MAX_CELLS = 6;

/** Cells along a side: 1 for a person; a large figurine (look.scale 1.5 and up) takes 2 × 2, 3 × 3… */
export function cellsOf(scale: number | undefined): number {
  const s = typeof scale === 'number' && Number.isFinite(scale) ? scale : 1;
  return s < ONE_CELL ? 1 : Math.min(MAX_CELLS, Math.round(s));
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
