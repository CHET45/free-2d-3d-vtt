// What a level is like seen from above, by rays dropped through it on a grid: where its roof begins and where a figurine
// can enter. Every page finds the same from the same file. Plain numbers, no scene.

import { drain } from '../core/steps.ts';

/** Calls back with the corners of each triangle, world metres; in steps when there are many (engine/core/steps.ts). */
export type Triangles = (each: (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) => void) => void | Generator<void, void, void>;

export interface LevelPlan {
  /** Where the roof begins, metres over the level's lowest point; null: the level is open to the sky. */
  roof: number | null;
  /** A free spot of floor in the middle of the level; null when there is no floor at all. */
  entry: [number, number, number] | null;
}

/** A ray met a surface at this height; `up`: it faces the sky. */
export interface Hit { y: number; up: boolean }

/** Between two rays, metres, and as many of them along a side at most. */
const STEP = 0.5;
const SIDE = 96;
/** Places of the grid looked at in all: a file of huge overlapping triangles ends the search, not the page. */
const BUDGET = 4_000_000;
/** A person needs this much height over the floor, metres. */
const TALL = 1.9;
/** Heights of one floor, metres. */
const EVEN = 0.3;
/** Surfaces this near lie on one another: the foot of a wall on its floor, metres. */
const TOUCH = 0.02;

/** Columns of the grid gone through in one step: over one spot may lie hundreds of surfaces. */
const COLUMNS = 128;

/** @param cut where the GM says the roof begins: nobody enters over it */
export function planOf(triangles: Triangles, w: number, d: number, cut?: number): LevelPlan {
  return drain(planSteps(triangles, w, d, cut));
}

/** planOf in steps. */
export function* planSteps(triangles: Triangles, w: number, d: number, cut?: number): Generator<void, LevelPlan, void> {
  const step = Math.max(STEP, Math.max(w, d) / SIDE);
  const [nx, nz] = [Math.max(1, Math.ceil(w / step)), Math.max(1, Math.ceil(d / step))];
  const columns: Hit[][] = Array.from({ length: nx * nz }, () => []);
  let budget = BUDGET;
  // a little off the middle of its place, or a ray would run along the seams of a level drawn by the same step
  const at = (i: number): number => (i + 0.4871) * step;
  const from = (v: number): number => Math.max(0, Math.ceil(v / step - 0.4871));
  const to = (v: number, n: number): number => Math.min(n - 1, Math.floor(v / step - 0.4871));
  const all = triangles((ax, ay, az, bx, by, bz, cx, cy, cz) => {
    // twice the area in the plan: below zero the triangle faces the sky; on edge it is no floor and no roof
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9 || budget <= 0) return;
    const [i0, i1] = [from(Math.min(ax, bx, cx)), to(Math.max(ax, bx, cx), nx)];
    const [k0, k1] = [from(Math.min(az, bz, cz)), to(Math.max(az, bz, cz), nz)];
    if (i1 < i0 || k1 < k0) return;
    budget -= (i1 - i0 + 1) * (k1 - k0 + 1);
    for (let k = k0; k <= k1; k++) {
      for (let i = i0; i <= i1; i++) {
        const [x, z] = [at(i), at(k)];
        const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
        const c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
        if (b >= 0 && c >= 0 && b + c <= 1) columns[k * nx + i].push({ y: ay + b * (by - ay) + c * (cy - ay), up: area < 0 });
      }
    }
  });
  if (all) yield* all;
  if (budget <= 0) return { roof: null, entry: null };
  for (const [i, c] of columns.entries()) {
    c.sort((a, b) => b.y - a.y);
    if (i % COLUMNS === COLUMNS - 1) yield;
  }
  const roof = roofOf(columns);
  return { roof, entry: yield* entryOf(columns, cut ?? roof ?? Infinity, nx, nz, at) };
}

/** Of what lies over the heads the lowest surface, column by column; most of them agree on where the roof begins. */
function roofOf(columns: readonly Hit[][]): number | null {
  const under: Hit[] = [];
  let met = 0;
  for (const c of columns) {
    if (c.length > 0) met++;
    const i = c.findIndex((hit, k) => k + 1 < c.length && hit.y - c[k + 1].y >= TALL);
    if (i >= 0) under.push(c[i]);
  }
  // the top of a wall faces the sky as a roof of one sheet does, but a level is not made of walls
  const ceilings = under.filter((h) => !h.up);
  const found = ceilings.length >= Math.max(4, met * 0.05) ? ceilings : under.length >= met * 0.5 ? under : [];
  if (found.length === 0) return null;
  const heights = found.map((h) => h.y).sort((a, b) => a - b);
  // the lintels of the doors are lower than the ceiling, and few
  return heights[Math.floor(heights.length * 0.2)];
}

/** The floors of a column, the highest surface first, with room over them, under the roof. */
export function floorsOf(column: readonly Hit[], roof: number): number[] {
  // where every surface has its other side, what is inside of a solid can be told: a wall that goes into its floor and roof
  const solid = column.filter((h) => h.up).length * 2 === column.length;
  return column.filter((hit) => {
    if (!hit.up || hit.y >= roof - TOUCH) return false;
    const over = column.filter((h) => h.y > hit.y + TOUCH);
    if (over.length === 0) return true;
    const next = over[over.length - 1].y;
    if (next - hit.y < TALL) return false;
    // else under a surface that faces up, the top of a wall, there is the wall
    return solid ? over.reduce((n, h) => n + (h.up ? 1 : -1), 0) === 0 : !over.some((h) => h.up && h.y <= next + TOUCH);
  }).map((h) => h.y);
}

function* entryOf(columns: readonly Hit[][], roof: number, nx: number, nz: number, at: (i: number) => number): Generator<void, LevelPlan['entry'], void> {
  const floors: number[][] = [];
  for (const c of columns) if (floors.push(floorsOf(c, roof)) % COLUMNS === 0) yield;
  const area = new Map<number, number>();
  for (const f of floors) for (const y of f) area.set(Math.round(y / EVEN), (area.get(Math.round(y / EVEN)) ?? 0) + 1);
  // of the storeys that are nearly as large as the largest the lowest
  const largest = Math.max(...area.values());
  const lowest = Math.min(...[...area].filter(([, n]) => n >= largest * 0.7).map(([y]) => y));
  if (!Number.isFinite(lowest)) return null;
  const level = lowest * EVEN;
  const floorAt = (i: number, k: number): number | undefined => (i < 0 || k < 0 || i >= nx || k >= nz ? undefined : floors[k * nx + i].find((y) => Math.abs(y - level) <= EVEN));
  let best: LevelPlan['entry'] = null;
  let least = Infinity;
  for (let k = 0; k < nz; k++) {
    for (let i = 0; i < nx; i++) {
      const y = floorAt(i, k);
      if (y === undefined) continue;
      let room = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (floorAt(i + a, k + b) !== undefined) room++;
      // a spot with floor all round it comes before any other, then the one nearest the middle
      const cost = Math.hypot(i - (nx - 1) / 2, k - (nz - 1) / 2) + (9 - room) * (nx + nz);
      if (cost >= least) continue;
      least = cost;
      best = [at(i), y, at(k)];
    }
  }
  return best;
}
