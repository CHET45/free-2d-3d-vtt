// Where one walks on a storey of a level out of a file: its floor and all one comes up to from it, a flight of stairs, a
// ramp, a dais. The hole before a figurine leaves it whole with what it stands on (hole.ts): he is put on those steps.
// Found from above, on a grid, for a file does not say what is stairs. Plain numbers, no scene.

import { castDown } from './raster.ts';
import type { Grid, Triangles } from './raster.ts';

/** What stays whole over a place of the grid is between two heights, world metres; the first over the second: nothing. */
export interface Climb extends Grid {
  /** Two a place: the lower and the upper. */
  spans: Float32Array;
}

/** Between two rays, metres, and as many of them along a side at most. */
const CELL = 0.1;
const SIDE = 400;
/** One goes up by so much from a place to the next, metres. */
const STEP = 0.4;
/** What is narrower is the top of a wall or a rail, metres. */
const BROAD = 0.5;
/** One comes to a part of so much floor from the rest of it, though no steps show how, unless it lies so high, square metres and metres. */
const AREA = 4;
const RAISED = 1;
/** With so much room under it only the slab one walks on stays, so thick, metres: what is behind it is a wall like any other. */
const ROOM = 1.9;
const SLAB = 0.4;
/** Surfaces this near lie on one another, metres. */
const TOUCH = 0.05;
/** Lower and higher than anything, metres: a video card need not know the infinite. */
const FAR = 1e4;
/** Places gone through in one step of the work. */
const PLACES = 4096;

/**
 * @param x @param z the least corner of the level, `w` and `d` its sides, metres
 * @param cut what is left of the walls ends there: their tops are no floor
 * @returns null when there is too much of it
 */
export function* climbSteps(triangles: Triangles, { x, z, w, d }: { x: number; z: number; w: number; d: number }, cut: number): Generator<void, Climb | null, void> {
  const cell = Math.max(CELL, Math.max(w, d) / SIDE);
  // one empty place all round
  const grid = { x: x - cell, z: z - cell, cell, nx: Math.ceil(w / cell) + 2, nz: Math.ceil(d / cell) + 2 };
  const { nx } = grid;
  const count = nx * grid.nz;
  const met: { place: number[]; y: number[]; up: boolean[] } = { place: [], y: [], up: [] };
  const whole = yield* castDown(triangles, grid, (place, y, up) => {
    if (y >= cut - TOUCH) return;
    met.place.push(place);
    met.y.push(y);
    met.up.push(up);
  });
  if (!whole) return null;

  // the surfaces of each place side by side, the highest first; those one may stand on by themselves
  const [ups, downs] = [listsOf(met, count, true), listsOf(met, count, false)];
  const { from, y } = ups;
  const all = y.length;
  /** Each surface of the place `to` one comes to from height `h`. */
  const beside = (to: number, h: number, each: (n: number) => void): void => {
    for (let n = from[to]; n < from[to + 1]; n++) if (Math.abs(y[n] - h) <= STEP) each(n);
  };
  const reach = Math.max(1, Math.round(BROAD / 2 / cell - 0.5));
  const around: number[] = [];
  for (let k = -reach; k <= reach; k++) for (let i = -reach; i <= reach; i++) around.push(k * nx + i);
  const inside = (place: number): boolean => {
    const [i, k] = [place % nx, Math.floor(place / nx)];
    return i >= reach && k >= reach && i < nx - reach && k < grid.nz - reach;
  };
  const broad = new Uint8Array(all);
  for (let p = 0; p < count; p++) {
    if (p % PLACES === PLACES - 1) yield;
    if (!inside(p)) continue;
    for (let n = from[p]; n < from[p + 1]; n++) {
      const under = (o: number): boolean => {
        let is = false;
        beside(p + o, y[n], () => { is = true; });
        return is;
      };
      if (around.every(under)) for (const o of around) beside(p + o, y[n], (m) => { broad[m] = 1; });
    }
  }

  // what hangs together by steps
  const part = new Int32Array(all).fill(-1);
  const parts: { size: number; low: number }[] = [];
  const place = new Int32Array(all);
  for (let p = 0; p < count; p++) place.fill(p, from[p], from[p + 1]);
  const queue = new Int32Array(all);
  for (let first = 0; first < all; first++) {
    if (broad[first] === 0 || part[first] >= 0) continue;
    const is = parts.push({ size: 0, low: Infinity }) - 1;
    let end = 1;
    queue[0] = first;
    part[first] = is;
    for (let at = 0; at < end; at++) {
      const n = queue[at];
      parts[is].low = Math.min(parts[is].low, y[n]);
      for (const o of [1, -1, nx, -nx]) {
        beside(place[n] + o, y[n], (m) => {
          if (broad[m] === 0 || part[m] >= 0) return;
          part[m] = is;
          queue[end++] = m;
        });
      }
      if (at % PLACES === PLACES - 1) yield;
    }
    parts[is].size = end;
  }
  const largest = parts.reduce((a, b) => (b.size > a.size ? b : a), { size: 0, low: 0 });
  const walked = parts.map((p) => p.size * cell * cell >= AREA && p.low <= largest.low + RAISED);

  const own = new Float32Array(count * 2);
  for (let p = 0; p < count; p++) {
    own[p * 2] = FAR;
    own[p * 2 + 1] = -FAR;
    for (let n = from[p]; n < from[p + 1]; n++) {
      if (part[n] < 0 || !walked[part[n]]) continue;
      own[p * 2] = footOf(y[n], p, ups, downs);
      own[p * 2 + 1] = y[n] + TOUCH;
      break;
    }
  }
  yield;
  // the side of a step lies between two places: each has what the highest of those round it has
  const spans = own.slice();
  const round = [-nx - 1, -nx, 1 - nx, -1, 1, nx - 1, nx, nx + 1];
  for (let p = nx + 1; p < count - nx - 1; p++) {
    for (const o of round) if (own[(p + o) * 2 + 1] > spans[p * 2 + 1]) spans.set(own.subarray((p + o) * 2, (p + o) * 2 + 2), p * 2);
  }
  return { ...grid, spans };
}

interface Lists {
  /** The surfaces of a place are from here to where those of the next begin. */
  from: Int32Array;
  y: Float32Array;
}
function listsOf(met: { place: number[]; y: number[]; up: boolean[] }, count: number, up: boolean): Lists {
  const from = new Int32Array(count + 1);
  for (let n = 0; n < met.y.length; n++) if (met.up[n] === up) from[met.place[n] + 1]++;
  for (let p = 0; p < count; p++) from[p + 1] += from[p];
  const y = new Float32Array(from[count]);
  const at = from.slice();
  for (let n = 0; n < met.y.length; n++) if (met.up[n] === up) y[at[met.place[n]]++] = met.y[n];
  for (let p = 0; p < count; p++) if (from[p + 1] - from[p] > 1) y.subarray(from[p], from[p + 1]).sort().reverse();
  return { from, y };
}

/** How far down what one walks on at a height goes: to the first room under it. */
function footOf(top: number, place: number, ups: Lists, downs: Lists): number {
  for (let n = downs.from[place]; n < downs.from[place + 1]; n++) {
    const under = downs.y[n];
    if (under >= top) continue;
    let floor = -Infinity;
    for (let m = ups.from[place]; m < ups.from[place + 1] && floor === -Infinity; m++) if (ups.y[m] <= under + TOUCH) floor = ups.y[m];
    if (floor > -Infinity && under - floor >= ROOM) return under - SLAB;
  }
  return -FAR;
}

/** Whether a point is of what stays whole. */
export function keeps({ x, z, cell, nx, nz, spans }: Climb, p: { x: number; y: number; z: number }): boolean {
  const [i, k] = [Math.floor((p.x - x) / cell), Math.floor((p.z - z) / cell)];
  if (i < 0 || k < 0 || i >= nx || k >= nz) return false;
  const at = (k * nx + i) * 2;
  return p.y > spans[at] && p.y < spans[at + 1];
}
