// What a level is like seen from above, by rays dropped through it on a grid: where its roof begins, which storeys it
// seems to have and where a figurine can enter. Every page finds the same from the same file. Plain numbers, no scene.

import { drain } from '../core/steps.ts';
import { LIMITS } from '../../shared/limits.ts';
import { FLOOR_GAP } from '../../shared/map2d.ts';
import { castDown, rayAt } from './raster.ts';
import type { Triangles } from './raster.ts';

/** A storey, metres over the level's lowest point. */
export interface Storey {
  /** Its floor. */
  y: number;
  /** What lies from here up goes with it: the ceiling of the storey below is the underside of this floor. */
  under: number;
  /** Found, not said: its floor lies over a good part of the storey below and covers whoever stands there; so does the lowest one of them. A ledge of a cave, the top of a hill and a gallery do not. */
  covers?: true;
}

export interface LevelPlan {
  /** Where the roof begins, metres over the level's lowest point; null: the level is open to the sky. */
  roof: number | null;
  /** A free spot of floor in the middle of the level; null when there is no floor at all. */
  entry: [number, number, number] | null;
  /** The storeys said, or those the level seems to have, the lowest first; none when it seems to be of one. */
  storeys: Storey[];
}

/** A ray met a surface at this height; `up`: it faces the sky. */
export interface Hit { y: number; up: boolean }

/** Between two rays, metres, and as many of them along a side at most. */
const STEP = 0.5;
const SIDE = 96;
/** A person needs this much height over the floor, metres. */
const TALL = 1.9;
/** Heights of one floor, metres. */
const EVEN = 0.3;
/** Surfaces this near lie on one another: the foot of a wall on its floor, metres. */
const TOUCH = 0.02;
/** A floor and the ceiling under it are no thicker, metres. */
const SLAB = 0.8;
/** A floor of one sheet has no underside: what goes with it begins so much under it, metres. */
const SHEET = 0.1;
/** A storey has so much floor at one height, square metres and as a share of the largest. */
const STOREY = [8, 0.1] as const;

/** An upper floor over this share of the lower one hides it. */
const COVERS = 1 / 3;

/** Columns of the grid gone through in one step: over one spot may lie hundreds of surfaces. */
const COLUMNS = 128;

/** What the GM said of the level, metres over its lowest point. */
export interface Said {
  /** Where the roof begins: nobody enters over it. */
  cut?: number;
  /** The floors of its storeys, the lowest first. */
  floors?: readonly number[];
  /** Surfaces nobody enters on or under. */
  water?: Triangles;
}

export function planOf(triangles: Triangles, w: number, d: number, said?: Said): LevelPlan {
  return drain(planSteps(triangles, w, d, said));
}

/** planOf in steps. */
export function* planSteps(triangles: Triangles, w: number, d: number, { cut, floors: said, water }: Said = {}): Generator<void, LevelPlan, void> {
  const step = Math.max(STEP, Math.max(w, d) / SIDE);
  const [nx, nz] = [Math.max(1, Math.ceil(w / step)), Math.max(1, Math.ceil(d / step))];
  const columns: Hit[][] = Array.from({ length: nx * nz }, () => []);
  const at = (i: number): number => rayAt(i, step);
  const grid = { x: 0, z: 0, cell: step, nx, nz };
  const met = yield* castDown(triangles, grid, (place, y, up) => { columns[place].push({ y, up }); });
  if (!met) return { roof: null, entry: null, storeys: (said ?? []).map((y) => ({ y, under: y - SHEET })) };
  for (const [i, c] of columns.entries()) {
    c.sort((a, b) => b.y - a.y);
    if (i % COLUMNS === COLUMNS - 1) yield;
  }
  const roof = roofOf(columns);
  const floors: number[][] = [];
  for (const c of columns) if (floors.push(floorsOf(c, cut ?? roof ?? Infinity)) % COLUMNS === 0) yield;
  const top = columns.reduce((n, c) => Math.max(n, c[0]?.y ?? 0), 0);
  const heights = said ?? storeysOf(floors, step * step, top);
  const wet = floors.map(() => -Infinity);
  if (water) yield* castDown(water, grid, (place, y) => { wet[place] = Math.max(wet[place], y); });
  const dry = water ? floors.map((f, i) => f.filter((y) => y > wet[i])) : floors;
  const covering = new Set(said ? [] : coveringOf(floors, columns, heights));
  return { roof, entry: entryOf(dry, nx, nz, at), storeys: heights.map((y) => ({ y, under: underOf(columns, y), ...(covering.has(y) ? { covers: true as const } : {}) })) };
}

/**
 * Of these heights, the lowest first, the lowest and each that lies over `COVERS` of the one kept before it. A house that
 * stands in its yard covers little of it: there the part of the yard under the house counts, when the storey has a roof.
 */
function coveringOf(floors: readonly number[][], columns: readonly Hit[][], heights: readonly number[]): number[] {
  const has = (f: readonly number[], y: number): boolean => f.some((v) => Math.abs(v - y) <= EVEN);
  const kept = heights.slice(0, 1);
  for (const y of heights.slice(1)) {
    const last = kept[kept.length - 1];
    const below = floors.flatMap((f, i) => (has(f, last) ? [i] : []));
    const both = below.filter((i) => has(floors[i], y));
    const roofed = (list: readonly number[], floor: number): number => list.filter((i) => columns[i][0].y > floor + FLOOR_GAP).length;
    if (both.length >= below.length * COVERS || (both.length >= roofed(below, last) * COVERS && roofed(both, y) > both.length / 2)) kept.push(y);
  }
  return kept;
}

/**
 * The heights with much floor at them, a storey apart from each other: a table top or a landing has little. The highest is
 * as far under the `top` of the level: in a house without a roof the tops of the walls are as large as a floor, but nothing
 * stands on them. An open terrace on the roof is not told from them: the GM adds it.
 */
function storeysOf(floors: readonly number[][], cell: number, top: number): number[] {
  const TENTH = 10;
  const at = new Map<number, number>();
  for (const f of floors) for (const y of f) if (y <= top - FLOOR_GAP) at.set(Math.round(y * TENTH), (at.get(Math.round(y * TENTH)) ?? 0) + cell);
  // a floor a little uneven falls into heights side by side
  const areas = [...at.keys()].map((h) => ({ h, area: [h - 1, h, h + 1].reduce((n, k) => n + (at.get(k) ?? 0), 0), own: at.get(h)! }))
    .sort((a, b) => b.area - a.area || b.own - a.own);
  const least = Math.max(STOREY[0], (areas[0]?.area ?? 0) * STOREY[1]);
  const found: number[] = [];
  for (const { h, area } of areas) if (area >= least && found.every((x) => Math.abs(x - h) >= FLOOR_GAP * TENTH)) found.push(h);
  if (found.length < LIMITS.sceneModel.floors.least) return [];
  const all = floors.flat();
  return found.slice(0, LIMITS.sceneModel.floors.most).sort((a, b) => a - b).map((h) => {
    const here = all.filter((y) => Math.abs(y * TENTH - h) <= 1.5).sort((a, b) => a - b);
    return here[here.length >> 1];
  });
}

/** Where the storey with its floor at `y` begins: the lowest of what faces down not far under it, but for a beam or a lamp. */
function underOf(columns: readonly Hit[][], y: number): number {
  const undersides = columns.flatMap((c) => {
    if (!c.some((h) => h.up && Math.abs(h.y - y) <= EVEN)) return [];
    const low = c.filter((h) => !h.up && h.y < y + TOUCH && h.y > y - SLAB);
    return low.length > 0 ? [low[low.length - 1].y] : [];
  }).sort((a, b) => a - b);
  return undersides.length > 0 ? Math.min(y - TOUCH, undersides[Math.floor(undersides.length * 0.2)]) : y - SHEET;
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

function entryOf(floors: readonly number[][], nx: number, nz: number, at: (i: number) => number): LevelPlan['entry'] {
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
