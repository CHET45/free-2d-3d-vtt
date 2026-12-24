// The soft end of the light on a dark 2D map: how clear each spot of what is seen now stands, a pixel each. The server
// says which edges of an area are the end of the light and not a wall (`WallsView.fade`): beside those the clearness falls
// away to nothing, inside the area, and where the light of another reaches the clearer of the two holds. Worked out once
// for a view that came, not at every frame. Pure.

import type { WallsView } from '../../shared/protocol.ts';

/** From how far inside the light starts to fall away, metres. */
export const FADE = 1;
/** Pixels to a metre, and at most so many for a whole map: the picture is laid over the map smoothed. */
const FINE = 6;
const MOST = 400_000;
/** How far past an edge by a wall the clearness goes on, pixels. */
const PAST = 3;

/** The edges of an area that end at a wall or at the edge of the map, in runs of points. `fade`: those of the area where the light ends. */
export function hardEdges(area: WallsView['areas'][number], fade: readonly number[]): Array<Array<[number, number]>> {
  const soft = new Set<number>();
  for (let i = 0; i < fade.length; i += 2) for (let k = 0; k < fade[i + 1]; k++) soft.add((fade[i] + k) % area.length);
  if (soft.size === 0) return [[...area, area[0]]];
  const out: Array<Array<[number, number]>> = [];
  // from an end of the light round to it again, so that no run is cut in two
  const from = [...soft][0] + 1;
  let run: Array<[number, number]> = [];
  for (let k = 0; k < area.length; k++) {
    const i = (from + k) % area.length;
    if (soft.has(i)) {
      if (run.length > 1) out.push(run);
      run = [];
      continue;
    }
    if (run.length === 0) run.push(area[i]);
    run.push(area[(i + 1) % area.length]);
  }
  return out;
}

export interface Softness { cols: number; rows: number; /** Pixels to a metre. */ px: number; /** 0 dark to 255 clear, row by row. */ clear: Uint8Array }

/** `w`, `h`: the map, metres. */
export function softness(areas: WallsView['areas'], fade: readonly number[][], w: number, h: number): Softness {
  const px = Math.min(FINE, Math.sqrt(MOST / (w * h)));
  const cols = Math.max(1, Math.ceil(w * px));
  const rows = Math.max(1, Math.ceil(h * px));
  const clear = new Uint8Array(cols * rows);
  /** By the pixel, the square of the distance to the nearest end of the light, pixels: of one area at a time. */
  const far = new Float32Array(cols * rows);
  /** Pixels just past an end of the light: nothing goes on there. */
  const ends = new Uint8Array(cols * rows);
  /** Pixels by a wall of an area, clear of its ends: it goes on there, whatever area ends beside it. */
  const walls = new Uint8Array(cols * rows);
  const reach = FADE * px;
  const near = reach * reach;
  const cross: number[] = [];
  // level at both ends of the fall: steep at the very end, it would show the pixels of this small picture as steps
  const fall = (d2: number): number => {
    const t = Math.sqrt(d2) / reach;
    return Math.max(1, Math.round(255 * t * t * (3 - 2 * t)));
  };
  areas.forEach((area, n) => {
    const p = area.map(([x, z]): [number, number] => [x * px, z * px]);
    const at = (of: 0 | 1, low: boolean, last: number): number => {
      const v = p.reduce((m, q) => (low ? Math.min(m, q[of]) : Math.max(m, q[of])), low ? Infinity : -Infinity);
      return Math.min(last, Math.max(0, low ? Math.floor(v) - PAST : Math.ceil(v) + PAST));
    };
    const [x0, x1, z0, z1] = [at(0, true, cols - 1), at(0, false, cols - 1), at(1, true, rows - 1), at(1, false, rows - 1)];
    for (let row = z0; row <= z1; row++) far.fill(near, row * cols + x0, row * cols + x1 + 1);
    const runs = fade[n] ?? [];
    const soft = new Uint8Array(p.length);
    for (let i = 0; i < runs.length; i += 2) for (let k = 0; k < runs[i + 1]; k++) soft[(runs[i] + k) % p.length] = 1;
    /** Every pixel nearer than `within` to the edge `i`, with the square of its distance. */
    const beside = (i: number, within: number, say: (c: number, d: number) => void): void => {
      const [[ax, az], [bx, bz]] = [p[i], p[(i + 1) % p.length]];
      const [dx, dz] = [bx - ax, bz - az];
      const long = dx * dx + dz * dz;
      const right = Math.min(x1, Math.ceil(Math.max(ax, bx) + within));
      const low = Math.min(z1, Math.ceil(Math.max(az, bz) + within));
      for (let row = Math.max(z0, Math.floor(Math.min(az, bz) - within)); row <= low; row++) {
        for (let col = Math.max(x0, Math.floor(Math.min(ax, bx) - within)); col <= right; col++) {
          const [x, z] = [col + 0.5 - ax, row + 0.5 - az];
          const t = long > 0 ? Math.min(1, Math.max(0, (x * dx + z * dz) / long)) : 0;
          say(row * cols + col, (x - t * dx) ** 2 + (z - t * dz) ** 2);
        }
      }
    };
    soft.forEach((is, i) => {
      if (is) beside(i, reach, (c, d) => { if (d < far[c]) far[c] = d; });
    });
    const past = (PAST + 1) ** 2;
    soft.forEach((is, i) => {
      if (!is) beside(i, PAST + 1, (c, d) => { if (d < past && far[c] >= past) walls[c] = 1; });
    });
    for (let row = z0; row <= z1; row++) {
      for (let c = row * cols + x0; c <= row * cols + x1; c++) if (far[c] < past) ends[c] = 1;
      const z = row + 0.5;
      cross.length = 0;
      for (let i = 0; i < p.length; i++) {
        const [a, b] = [p[i], p[(i + 1) % p.length]];
        if ((a[1] <= z) !== (b[1] <= z)) cross.push(a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      cross.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cross.length; i += 2) {
        const last = Math.min(x1, Math.ceil(cross[i + 1] - 0.5) - 1);
        for (let col = Math.max(x0, Math.ceil(cross[i] - 0.5)); col <= last; col++) {
          const c = row * cols + col;
          const v = far[c] >= near ? 255 : fall(far[c]);
          if (v > clear[c]) clear[c] = v;
        }
      }
    }
  });
  // the edges by the walls are drawn sharp over this picture (view.ts): it goes on past them, or they would be grey
  for (let pass = 0; pass < PAST; pass++) {
    const was = clear.slice();
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const c = row * cols + col;
        if (was[c] !== 0 || (ends[c] !== 0 && walls[c] === 0)) continue;
        let v = 0;
        for (let z = Math.max(0, row - 1); z <= Math.min(rows - 1, row + 1); z++) {
          for (let x = Math.max(0, col - 1); x <= Math.min(cols - 1, col + 1); x++) v = Math.max(v, was[z * cols + x]);
        }
        clear[c] = v;
      }
    }
  }
  return { cols, rows, px, clear };
}

/** Shares of a cell's two neighbours on each side and its own, of 9. */
const TAPS = [1, 2, 3, 2, 1];

/**
 * What was seen before, 0 to 255 by the cell, its outline rounded: laid over the map as cells it would show as steps. The
 * outline stays where it was, half a cell to either side, so nothing shows past a wall that did not before.
 */
export function roundSeen(seen: (cell: number) => boolean, cols: number, rows: number): Uint8Array {
  const own = new Uint8Array(cols * rows);
  const across = new Uint8Array(cols * rows);
  const out = new Uint8Array(cols * rows);
  for (let c = 0; c < own.length; c++) own[c] = seen(c) ? 1 : 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let v = 0;
      for (let k = -2; k <= 2; k++) v += TAPS[k + 2] * own[row * cols + Math.min(cols - 1, Math.max(0, col + k))];
      across[row * cols + col] = v;
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let v = 0;
      for (let k = -2; k <= 2; k++) v += TAPS[k + 2] * across[Math.min(rows - 1, Math.max(0, row + k)) * cols + col];
      const t = Math.min(1, Math.max(0, (v / 81 - 0.25) * 2));
      out[row * cols + col] = Math.round(255 * t * t * (3 - 2 * t));
    }
  }
  return out;
}
