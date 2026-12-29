// The sight of one scene: static triangles in a BVH, the dynamic occluder boxes on top, and the surface cells.
// A character's sight is all-round, with no range limit unless the caller gives one (the dark, shared/dark.ts): a target is seen when any of its sample points has a clear
// segment from the eye; a cell is seen when its test point and at least one of its extra samples (cells.ts) have a
// clear segment from the eye (a cell without extras: its test point alone) and the eye is before the surface at one of
// the three: on uneven ground the triangle at the centre may face away while the rest of the cell is in plain view.
// Pure: the server runs it per character; a camera never enters it.
//
// Two layers, so the cheap part can live apart from the costly one (entity verdicts on the main thread,
// cells in a worker): `createSightCore(index, occluders)` answers segments, targets and stances and has no cells;
// `createSight` builds the index, a core and the cells on top. A character's eye and sample points come from
// `stand` only, which checks the stance against the geometry.

import type { Vec3 } from '../model.ts';
import { boxBlocker, boxEntry, buildOccluders, insideBoxes } from './boxes.ts';
import type { OccluderSet, SightBox } from './boxes.ts';
import { buildCells, cellAt } from './cells.ts';
import type { CellTable } from './cells.ts';
import { EYE_HEIGHT, FIGURE_HEIGHT, UP } from './points.ts';
import { cutsTriangle, firstHitFacing, firstHitT, indexTriangles, segmentBlocker } from './tris.ts';
import type { TriangleIndex } from './tris.ts';

export interface SightTarget {
  id: string;
  points: readonly Vec3[];
  /** The id of the target's own occluder box, which never hides the target itself. */
  ignore?: string;
}

/**
 * Where a character really looks from and can be seen at, after checking its stance against the geometry.
 * `blind`: its feet are inside a solid or a closed occluder box even when lifted a little; it then sees nothing
 * (`eye` null) and has no sample points, so no one sees it either (what the table does then is a later task's
 * decision; the server should tell the GM).
 */
export interface Stance {
  eye: Vec3 | null;
  /** Feet + 0.2 m, chest, head: each lowered under a ceiling if one is closer. */
  points: Vec3[];
  blind: boolean;
}

export interface SightOptions {
  /** Voxel edge of the surface cells, metres (default 0.5). */
  cellSize?: number;
  /** Metres a cell's test point stands off its surface (default 0.05). */
  nudge?: number;
  occluders?: readonly SightBox[];
  /**
   * Boxes that may ever close (every door, cage and hatch in its closed pose): no cell spans one. Defaults to
   * `occluders`; pass all of them, open or not, so that a cell never reaches past a door that closes later.
   */
  splitters?: readonly SightBox[];
  /** World boxes of the map parts (the sight file's `parts`): each cell names the first holding its centre. */
  parts?: ReadonlyArray<{ readonly min: readonly number[]; readonly max: readonly number[] }>;
  /** The cells as an older version made them (cells.ts `CELL_RULES`). */
  rules?: number;
}

/** Sight without cells: segments, targets and stances against the static triangles and the occluder boxes. */
export interface SightCore {
  readonly index: TriangleIndex;
  readonly occluders: OccluderSet;
  /** Replaces the dynamic occluders (doors closed, cages down); the static index stays. */
  setOccluders(boxes: readonly SightBox[]): void;
  /** Is the segment a→b clear of static triangles and occluder boxes (except the boxes `ignore` and `also`)? */
  clear(a: Vec3, b: Vec3, ignore?: string, also?: string): boolean;
  /** Is any of the points seen from `eye`? */
  sees(eye: Vec3, points: readonly Vec3[], ignore?: string): boolean;
  /** Ids of the targets seen from `eye`, in the given order. */
  visibleTargets(eye: Vec3, targets: readonly SightTarget[]): string[];
  /**
   * The eye and the sample points of a character standing at `feet` on a surface whose outward normal is `up`:
   * each point is lifted from the feet along `up` and stopped 5 cm under the first static triangle or closed box
   * above, so an eye never pokes through a low or thin ceiling.
   */
  stand(feet: Vec3, opts?: { up?: Vec3; eyeHeight?: number; height?: number }): Stance;
}

/** The core with the surface cells on top. */
export interface Sight extends SightCore {
  readonly cells: CellTable;
  /** The cell of a surface point with normal `n` (see `cellAt`), or -1. */
  cellOf(p: Vec3, n: Vec3): number;
  /** Ids of the cells seen from `eye`, sorted. */
  visibleCells(eye: Vec3, dark?: CellsInDark): Uint32Array;
}

/** What of the cells may be seen at all: those within `range` metres of the eye and those with a mark in `lit`, one byte each. */
export interface CellsInDark {
  range: number;
  lit?: Uint8Array | null;
  /** An occluder box that does not block (a lamp's own, when the eye is its flame). */
  ignore?: string;
}

/** Heights above the feet tried as the base of a stance, when the feet themselves sit on or in a surface. */
const BASE_LIFTS = [0.02, 0.1];
/** Metres a lifted point stays under the ceiling it would hit. */
const HEAD_CLEARANCE = 0.05;

/** Bins per cube face edge of the direction map of blockers, fine and coarse. */
const DIR_BINS = 128;
const COARSE_BINS = 32;

/** The sight core of a scene's static triangles (already indexed) and its occluder boxes now. */
export function createSightCore(index: TriangleIndex, boxes: readonly SightBox[] = []): SightCore {
  let occluders = buildOccluders(boxes);
  // The last blocking triangle: the next segment usually hits it too
  let hint = -1;

  const clear = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, ignore?: string, also?: string): boolean => {
    const hit = segmentBlocker(index, ax, ay, az, bx, by, bz, hint);
    if (hit >= 0) {
      hint = hit;
      return false;
    }
    return boxBlocker(occluders, ax, ay, az, bx, by, bz, ignore, also) < 0;
  };

  const sees = (eye: Vec3, points: readonly Vec3[], ignore?: string): boolean => {
    for (const p of points) if (clear(eye[0], eye[1], eye[2], p[0], p[1], p[2], ignore)) return true;
    return false;
  };

  return {
    index,
    get occluders() {
      return occluders;
    },
    setOccluders(list) {
      occluders = buildOccluders(list);
    },
    clear: (a, b, ignore, also) => clear(a[0], a[1], a[2], b[0], b[1], b[2], ignore, also),
    sees,
    visibleTargets(eye, targets) {
      return targets.filter((t) => sees(eye, t.points, t.ignore)).map((t) => t.id);
    },
    stand(feet, opts = {}) {
      const raw = opts.up ?? UP;
      const len = Math.hypot(raw[0], raw[1], raw[2]);
      const up: Vec3 = len > 0 ? [raw[0] / len, raw[1] / len, raw[2] / len] : UP;
      const eyeH = opts.eyeHeight ?? EYE_HEIGHT;
      const h = opts.height ?? FIGURE_HEIGHT;
      const box = index.bvh.box;
      const reach = Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]) + 1;
      const at = (d: number): Vec3 => [feet[0] + up[0] * d, feet[1] + up[1] * d, feet[2] + up[2] * d];
      // Inside a closed solid: the first surface straight up is a back face; or inside a closed box
      const inside = (p: Vec3): boolean => insideBoxes(occluders, p[0], p[1], p[2])
        || firstHitFacing(index, p[0], p[1], p[2], p[0] + up[0] * reach, p[1] + up[1] * reach, p[2] + up[2] * reach) === -1;
      const lift = BASE_LIFTS.find((d) => !inside(at(d)));
      if (lift === undefined) return { eye: null, points: [], blind: true };
      // The room above the base, up to the highest wanted point
      const top = Math.max(eyeH, 0.95 * h);
      const base = at(lift), end = at(top);
      let room = top - lift;
      const ts = firstHitT(index, base[0], base[1], base[2], end[0], end[1], end[2]);
      const tb = boxEntry(occluders, base[0], base[1], base[2], end[0], end[1], end[2]);
      for (const t of [ts, tb]) if (t >= 0) room = Math.min(room, t * (top - lift) - HEAD_CLEARANCE);
      const point = (want: number): Vec3 => (want <= lift ? at(Math.min(want, lift)) : at(lift + Math.max(0, Math.min(want - lift, room))));
      return {
        eye: point(eyeH),
        points: [point(Math.max(lift, Math.min(0.2, h / 2))), point(0.7 * h), point(0.95 * h)],
        blind: false,
      };
    },
  };
}

/** Builds the sight of a scene from its static triangles (nine floats each, world metres, outward wound). */
export function createSight(triangles: Float32Array | Float64Array, opts: SightOptions = {}): Sight {
  const index = indexTriangles(triangles);
  const core = createSightCore(index, opts.occluders ?? []);
  const splitters = buildOccluders(opts.splitters ?? opts.occluders ?? []);
  const cells = buildCells(index, { size: opts.cellSize, nudge: opts.nudge, splitters, parts: opts.parts, rules: opts.rules });
  // The last triangle that blocked an extra sample: the next one usually hits it too
  let hint = -1;
  // Per direction from the eye (a cube map), the triangle that last blocked a segment that way. Cells are visited
  // in key order, so nearby cells follow each other; a far cell is usually blocked by the same near wall triangle as
  // its neighbours in direction. The map only orders the tries: every answer is still an exact segment test.
  const fine = new Int32Array(6 * DIR_BINS * DIR_BINS);
  const coarse = new Int32Array(6 * COARSE_BINS * COARSE_BINS);

  return {
    index,
    cells,
    get occluders() {
      return core.occluders;
    },
    setOccluders: (boxes) => core.setOccluders(boxes),
    clear: (a, b, ignore, also) => core.clear(a, b, ignore, also),
    sees: (eye, points, ignore) => core.sees(eye, points, ignore),
    visibleTargets: (eye, targets) => core.visibleTargets(eye, targets),
    stand: (feet, o) => core.stand(feet, o),
    cellOf: (p, n) => cellAt(cells, index, p, n, splitters),
    visibleCells(eye, dark) {
      const [ex, ey, ez] = eye;
      const reach = dark === undefined ? Infinity : dark.range * dark.range;
      const lit = dark?.lit ?? null;
      const own = dark?.ignore;
      const { count, surface, point, normal, extra, extraNormal, extraCount } = cells;
      const occluders = core.occluders;
      const out = new Uint32Array(count);
      let n = 0;
      fine.fill(-1);
      coarse.fill(-1);
      const N = DIR_BINS, C = COARSE_BINS;
      let last = -1;
      for (let i = 0; i < count; i++) {
        const o = i * 3;
        const more = extraCount[i];
        // The eye must be before the surface at the centre or at an extra sample (at their test points, the stricter way)
        let front = (ex - surface[o]) * normal[o] + (ey - surface[o + 1]) * normal[o + 1] + (ez - surface[o + 2]) * normal[o + 2] > 1e-9;
        for (let e = i * 6, end = e + more * 3; e < end && !front; e += 3) {
          front = (ex - extra[e]) * extraNormal[e] + (ey - extra[e + 1]) * extraNormal[e + 1] + (ez - extra[e + 2]) * extraNormal[e + 2] > 1e-9;
        }
        if (!front) continue;
        const px = point[o], py = point[o + 1], pz = point[o + 2];
        // The bin of the direction: cube face by the major axis, then the two minor ones
        const dx = px - ex, dy = py - ey, dz = pz - ez;
        // out of the eye's own range, and no lamp lights it
        if (dx * dx + dy * dy + dz * dz > reach && (lit === null || lit[i] === 0)) continue;
        const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
        let face: number, u: number, v: number, m: number;
        if (ax >= ay && ax >= az) { face = dx > 0 ? 0 : 1; u = dy; v = dz; m = ax; }
        else if (ay >= az) { face = dy > 0 ? 2 : 3; u = dx; v = dz; m = ay; }
        else { face = dz > 0 ? 4 : 5; u = dx; v = dy; m = az; }
        if (m === 0) continue;
        let bu = Math.floor((u / m + 1) * 0.5 * N), bv = Math.floor((v / m + 1) * 0.5 * N);
        if (bu >= N) bu = N - 1;
        if (bv >= N) bv = N - 1;
        const bin = (face * N + bu) * N + bv;
        const cbin = (face * C + ((bu * C / N) | 0)) * C + ((bv * C / N) | 0);

        // Try the blockers of this direction, its neighbours, the last one found and the coarse bin
        let blocked = false;
        for (let c = 0; c < 6; c++) {
          const k = c === 0 ? fine[bin] : c === 1 ? (bv > 0 ? fine[bin - 1] : -1) : c === 2 ? (bv < N - 1 ? fine[bin + 1] : -1)
            : c === 3 ? (bu > 0 ? fine[bin - N] : -1) : c === 4 ? (bu < N - 1 ? fine[bin + N] : -1) : c === 5 ? last : -1;
          if (k >= 0 && cutsTriangle(index, k, ex, ey, ez, px, py, pz)) {
            fine[bin] = k;
            last = k;
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          const kc = coarse[cbin];
          if (kc >= 0 && cutsTriangle(index, kc, ex, ey, ez, px, py, pz)) {
            fine[bin] = kc;
            last = kc;
            blocked = true;
          }
        }
        if (!blocked) {
          const k = segmentBlocker(index, ex, ey, ez, px, py, pz, -1);
          if (k >= 0) {
            fine[bin] = k;
            coarse[cbin] = k;
            last = k;
            blocked = true;
          }
        }
        if (blocked || boxBlocker(occluders, ex, ey, ez, px, py, pz, own) >= 0) continue;
        // The centre is seen; so must be one more sample, when the cell has any
        let seen = more === 0;
        for (let k = 0; k < more && !seen; k++) {
          const e = i * 6 + k * 3;
          const qx = extra[e], qy = extra[e + 1], qz = extra[e + 2];
          if (last >= 0 && cutsTriangle(index, last, ex, ey, ez, qx, qy, qz)) continue;
          if (hint >= 0 && cutsTriangle(index, hint, ex, ey, ez, qx, qy, qz)) continue;
          const t = segmentBlocker(index, ex, ey, ez, qx, qy, qz, -1);
          if (t >= 0) {
            hint = t;
            continue;
          }
          seen = boxBlocker(occluders, ex, ey, ez, qx, qy, qz, own) < 0;
        }
        if (seen) out[n++] = i;
      }
      return out.slice(0, n);
    },
  };
}
