// Explored space as surface cells. Every static triangle is sampled about every quarter cell. A cell is one voxel
// of the world grid (0.5 m by default), one of six facings (the dominant axis of the surface normal) and one part:
// the samples of a voxel and facing are split into parts that reach each other without crossing geometry, so a
// cell never spans a wall, even a wall standing inside one voxel. Floors, walls, ceilings and slopes alike get
// cells and the two sides of a thin wall stay apart.
//
// A part grows from a seed, the sample nearest the mean of the samples still unassigned; it takes every sample
// whose segment from the seed is clear. The seed is the cell's centre, always a point on a real surface, and every
// sample of the cell has a clear segment to it. Samples buried inside a solid (floor under a wall, a wall face
// inside a slab, a face lying on another solid) are left out, and so are samples with another surface closer than COVER
// before them (ground under a path laid on it, a wall behind a board): nobody ever sees them, and a cell of theirs would
// keep dark the strip of the wall beside the board. A voxel with only such samples has no cell.
//
// Every cell also keeps up to two more test points (`extra`): the samples of its part farthest from the centre and
// from each other. A cell counts as seen when its centre and at least one of them are (a cell with none is judged by
// its centre), so a cell half hidden behind a crate or a door jamb is not lit by its centre alone. Each keeps the normal
// of its own triangle: a cell of uneven ground is turned to the eye when any of the three is. And every cell
// names the map part it belongs to (`cellPart`): the first part box holding its centre, or 0, «always drawn».
//
// Ids: cells sorted by key, the id is the index. The key depends only on the world grid and the geometry, not on
// the order of the triangles, so the same geometry always gives the same ids. Keep explored space by key when the
// geometry may change. The grid is shifted by a quarter voxel so that floors at whole and half metres lie inside a
// voxel layer rather than on its boundary.

import type { Vec3 } from '../model.ts';
import { boxBlocker } from './boxes.ts';
import type { OccluderSet } from './boxes.ts';
import { firstHitFacing, firstHitT, segmentBlocker } from './tris.ts';
import type { TriangleIndex } from './tris.ts';

export const CELL_SIZE = 0.5;
/** Metres the test point of a cell stands off its surface, along the surface normal (less under a closer cover). */
export const CELL_NUDGE = 0.05;
/** Parts per voxel and facing; samples beyond the last part are dropped (never seen). */
export const MAX_PARTS = 16;
/** More test points per cell, at most (`CellTable.extra`). */
export const MAX_EXTRA = 2;
/** Offset of the grid, in voxels. */
export const GRID_SHIFT = 0.25;
/** Metres: nobody looks into a gap narrower than this. */
const COVER = 0.15;
/**
 * Goes up with every change of what cells the same geometry gives. The rules that wrote an explored space are kept
 * (`CellOptions.rules`): it is carried over from the table they give (server/fog-cells.ts). 1: up to 0.2.0, without COVER.
 */
export const CELL_RULES = 2;
/** Metres off the surface where the buried test starts: inside whatever solid the face lies on. */
const BURY_EPS = 1e-3;

export interface CellTable {
  /** Edge of a voxel, metres. */
  readonly size: number;
  readonly nudge: number;
  readonly count: number;
  /** Sorted packed keys (see `cellKey`); the id of a cell is its index. */
  readonly keys: Float64Array;
  /** Three numbers per cell: the centre on the surface. */
  readonly surface: Float64Array;
  /** Three numbers per cell: the point sight is tested against, the centre nudged along the normal. */
  readonly point: Float64Array;
  /** Three numbers per cell: the unit normal of the surface at the centre. */
  readonly normal: Float32Array;
  /**
   * Six numbers per cell: up to two more test points (samples of the cell's part, nudged off their surface like the
   * centre), farthest from the centre and from each other; `extraCount` says how many are filled.
   */
  readonly extra: Float64Array;
  /** Six numbers per cell: the unit normals of the surface at the `extra` points. */
  readonly extraNormal: Float32Array;
  /** Per cell: how many of its `extra` points there are, 0 to 2. */
  readonly extraCount: Uint8Array;
  /** Per cell: 1 + the index of the first part box holding its centre (`CellOptions.parts`); 0 when none does. */
  readonly cellPart: Uint16Array;
}

/** Facing of a normal: 0 +x, 1 −x, 2 +y, 3 −y, 4 +z, 5 −z. Ties go to y, then x. */
export function faceOf(nx: number, ny: number, nz: number): number {
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  if (ay >= ax && ay >= az) return ny >= 0 ? 2 : 3;
  if (ax >= az) return nx >= 0 ? 0 : 1;
  return nz >= 0 ? 4 : 5;
}

/** The voxel index of a coordinate on the shifted grid. */
export function voxelOf(v: number, size: number): number {
  return Math.floor(v / size + GRID_SHIFT);
}

// Key layout, high to low: face 3 bits, y 14 bits, z 16 bits, x 16 bits, part 4 bits = 53 bits, a safe integer
const OFF_Y = 8192, OFF_XZ = 32768;
const S4 = 16, S16 = 65536, S14 = 16384;

/** The key of the voxel holding (x, y, z), facing `face`, part `part` (±4 km in y and ±16 km in x, z at 0.5 m). */
export function cellKey(x: number, y: number, z: number, size: number, face: number, part = 0): number {
  const ix = voxelOf(x, size) + OFF_XZ, iy = voxelOf(y, size) + OFF_Y, iz = voxelOf(z, size) + OFF_XZ;
  if (ix < 0 || iz < 0 || iy < 0 || ix >= S16 || iz >= S16 || iy >= S14) throw new RangeError('point outside the sight grid');
  return (((face * S14 + iy) * S16 + iz) * S16 + ix) * S4 + part;
}

export function unpackKey(key: number): { ix: number; iy: number; iz: number; face: number; part: number } {
  let rest = key;
  const part = rest % S4;
  rest = (rest - part) / S4;
  const ix = rest % S16;
  rest = (rest - ix) / S16;
  const iz = rest % S16;
  rest = (rest - iz) / S16;
  const iy = rest % S14;
  const face = (rest - iy) / S14;
  return { ix: ix - OFF_XZ, iy: iy - OFF_Y, iz: iz - OFF_XZ, face, part };
}

/** Index of the cell with this key, or -1. */
export function findKey(table: CellTable, key: number): number {
  const i = lowerBound(table, key);
  return i < table.count && table.keys[i] === key ? i : -1;
}

function lowerBound(table: CellTable, key: number): number {
  const { keys } = table;
  let lo = 0, hi = table.count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] < key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Every cell (each part) of the voxel and facing of a surface point. */
export function cellsAt(table: CellTable, p: Vec3, n: Vec3): number[] {
  const base = cellKey(p[0], p[1], p[2], table.size, faceOf(n[0], n[1], n[2]), 0);
  const out: number[] = [];
  for (let i = lowerBound(table, base); i < table.count && table.keys[i] < base + S4; i++) out.push(i);
  return out;
}

/**
 * The cell a surface point belongs to: of the parts of its voxel, nearest centre first, the first whose test point
 * has a clear segment to the point (nudged along `n`), past the static triangles and the `splitters` the cells were
 * built with; -1 when none has. A page without the geometry should instead take the most hidden state among
 * `cellsAt`.
 */
export function cellAt(table: CellTable, index: TriangleIndex, p: Vec3, n: Vec3, splitters?: OccluderSet): number {
  const nl = Math.hypot(n[0], n[1], n[2]) || 1;
  const qx = p[0] + (n[0] / nl) * table.nudge, qy = p[1] + (n[1] / nl) * table.nudge, qz = p[2] + (n[2] / nl) * table.nudge;
  const parts = cellsAt(table, p, n);
  const d = (i: number): number => (table.surface[i * 3] - p[0]) ** 2 + (table.surface[i * 3 + 1] - p[1]) ** 2 + (table.surface[i * 3 + 2] - p[2]) ** 2;
  parts.sort((a, b) => d(a) - d(b));
  for (const i of parts) {
    const o = i * 3;
    const ax = table.point[o], ay = table.point[o + 1], az = table.point[o + 2];
    if (segmentBlocker(index, ax, ay, az, qx, qy, qz, -1) >= 0) continue;
    if (splitters && boxBlocker(splitters, ax, ay, az, qx, qy, qz) >= 0) continue;
    return i;
  }
  return -1;
}

/** Ties between equally near samples go to the smaller x, then y, then z, so the triangle order never matters. */
const TIE = 1e-9;
/** An extra sample stands at least this share of a voxel away from the centre and from the other extra. */
const EXTRA_APART = 1 / 8;

export interface CellOptions {
  size?: number;
  nudge?: number;
  /**
   * Boxes that may close (doors, cages, hatches in their closed pose): no cell spans one, and samples whose test
   * point lies inside one are dropped.
   */
  splitters?: OccluderSet;
  /** World boxes of the map parts: a cell belongs to the first that holds its centre (`CellTable.cellPart`). */
  parts?: ReadonlyArray<{ readonly min: readonly number[]; readonly max: readonly number[] }>;
  /** The table as the rules of an older version gave it (default CELL_RULES). */
  rules?: number;
}

export function buildCells(index: TriangleIndex, opts: CellOptions = {}): CellTable {
  const size = opts.size ?? CELL_SIZE;
  const nudge = opts.nudge ?? CELL_NUDGE;
  const covers = (opts.rules ?? CELL_RULES) > 1;
  const splitters = opts.splitters;
  const step = size / 2;
  const { tri } = index;
  const box = index.bvh.box;
  // Long enough to leave the scene from anywhere in it
  const reach = Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]) + 1;

  // Unburied samples: x, y, z, weight, triangle slot; grouped by voxel and facing
  const sX: number[] = [], sY: number[] = [], sZ: number[] = [], sW: number[] = [], sTri: number[] = [];
  const groups = new Map<number, number[]>();
  const triN = new Float64Array(index.count * 3);

  const buried = (x: number, y: number, z: number, nx: number, ny: number, nz: number): boolean => {
    const qx = x + nx * BURY_EPS, qy = y + ny * BURY_EPS, qz = z + nz * BURY_EPS;
    if (firstHitFacing(index, qx, qy, qz, qx + nx * reach, qy + ny * reach, qz + nz * reach) === -1) return true;
    // Straight up too: a wall face inside a floor slab looks sideways along the slab but leaves it upwards
    if (ny < 0.99 && ny > -0.99 && firstHitFacing(index, qx, qy, qz, qx, qy + reach, qz) === -1) return true;
    if (covers && firstHitT(index, qx, qy, qz, x + nx * COVER, y + ny * COVER, z + nz * COVER) >= 0) return true;
    if (splitters && splitters.count > 0) {
      const tx = x + nx * nudge, ty = y + ny * nudge, tz = z + nz * nudge;
      if (boxBlocker(splitters, tx, ty, tz, tx, ty, tz) >= 0) return true;
    }
    return false;
  };

  for (let k = 0; k < index.count; k++) {
    const o = k * 9;
    const ax = tri[o], ay = tri[o + 1], az = tri[o + 2];
    const e1x = tri[o + 3], e1y = tri[o + 4], e1z = tri[o + 5];
    const e2x = tri[o + 6], e2y = tri[o + 7], e2z = tri[o + 8];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    if (!(nl > 1e-12)) continue;
    nx /= nl; ny /= nl; nz /= nl;
    triN[k * 3] = nx; triN[k * 3 + 1] = ny; triN[k * 3 + 2] = nz;
    const face = faceOf(nx, ny, nz);

    // The longest edge P→Q is the u axis; R the third vertex
    const v: Vec3[] = [[ax, ay, az], [ax + e1x, ay + e1y, az + e1z], [ax + e2x, ay + e2y, az + e2z]];
    const len = (i: number, j: number): number => Math.hypot(v[j][0] - v[i][0], v[j][1] - v[i][1], v[j][2] - v[i][2]);
    const edges: Array<[number, number, number]> = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
    let [pi, qi, ri] = edges[0];
    let L = len(pi, qi);
    for (const [i, j, r] of edges.slice(1)) {
      const l = len(i, j);
      if (l > L) { L = l; pi = i; qi = j; ri = r; }
    }
    const P = v[pi], Q = v[qi], R = v[ri];
    const ux = (Q[0] - P[0]) / L, uy = (Q[1] - P[1]) / L, uz = (Q[2] - P[2]) / L;
    const wx = R[0] - P[0], wy = R[1] - P[1], wz = R[2] - P[2];
    const ru = wx * ux + wy * uy + wz * uz;
    let vx = wx - ru * ux, vy = wy - ru * uy, vz = wz - ru * uz;
    const H = Math.hypot(vx, vy, vz);
    if (!(H > 1e-9)) continue;
    vx /= H; vy /= H; vz /= H;

    // Bands across v; in each, samples along the band's lower (wider) edge, each lifted into the triangle
    const nv = Math.max(1, Math.ceil(H / step));
    for (let r = 0; r < nv; r++) {
      const v0 = (r * H) / nv, v1 = ((r + 1) * H) / nv;
      const f = v0 / H;
      const a0 = f * ru, a1 = L + f * (ru - L);
      const width = a1 - a0;
      const nu = Math.max(1, Math.ceil(width / step));
      const du = width / nu;
      for (let c = 0; c < nu; c++) {
        const u = a0 + (c + 0.5) * du;
        // Height of the triangle above the u axis at u
        const top = u <= ru ? (ru > 0 ? (H * u) / ru : H) : (L > ru ? (H * (L - u)) / (L - ru) : H);
        const hi = Math.min(v1, top);
        const vv = (v0 + hi) / 2;
        const w = du * (hi - v0);
        const x = P[0] + u * ux + vv * vx, y = P[1] + u * uy + vv * vy, z = P[2] + u * uz + vv * vz;
        if (buried(x, y, z, nx, ny, nz)) continue;
        const key = cellKey(x, y, z, size, face, 0);
        let list = groups.get(key);
        if (!list) groups.set(key, (list = []));
        list.push(sX.length);
        sX.push(x); sY.push(y); sZ.push(z);
        // Tiny weights still count, so that a cell of slivers has a mean
        sW.push(w > 1e-12 ? w : 1e-12);
        sTri.push(k);
      }
    }
  }

  // Split every group into parts and pick each part's centre
  const cellKeys: number[] = [], cellSample: number[] = [], cellExtra: number[][] = [];
  const apart2 = (EXTRA_APART * size) ** 2;
  const dist2 = (a: number, b: number): number => (sX[a] - sX[b]) ** 2 + (sY[a] - sY[b]) ** 2 + (sZ[a] - sZ[b]) ** 2;
  /** The sample of `list` with the largest `score` of at least `min` (ties to the smaller x, y, z); -1 when none reaches it. */
  const farthest = (list: number[], score: (s: number) => number, min: number): number => {
    let best = -1, bestD = -Infinity;
    for (const s of list) {
      const d = score(s);
      if (d < min) continue;
      if (d > bestD + TIE || (d >= bestD - TIE && best >= 0 && before(sX[s], sY[s], sZ[s], sX[best], sY[best], sZ[best]))) {
        bestD = Math.max(d, bestD);
        best = s;
      }
    }
    return best;
  };
  const tx = (s: number): number => sX[s] + triN[sTri[s] * 3] * nudge;
  const ty = (s: number): number => sY[s] + triN[sTri[s] * 3 + 1] * nudge;
  const tz = (s: number): number => sZ[s] + triN[sTri[s] * 3 + 2] * nudge;
  let hint = -1;
  for (const [base, all] of groups) {
    let rest = all;
    for (let part = 0; rest.length > 0 && part < MAX_PARTS; part++) {
      let sw = 0, mx = 0, my = 0, mz = 0;
      for (const s of rest) { sw += sW[s]; mx += sW[s] * sX[s]; my += sW[s] * sY[s]; mz += sW[s] * sZ[s]; }
      mx /= sw; my /= sw; mz /= sw;
      let seed = -1, best = Infinity;
      for (const s of rest) {
        const d = (sX[s] - mx) ** 2 + (sY[s] - my) ** 2 + (sZ[s] - mz) ** 2;
        if (d < best - TIE || (d <= best + TIE && seed >= 0 && before(sX[s], sY[s], sZ[s], sX[seed], sY[seed], sZ[seed]))) {
          best = Math.min(d, best);
          seed = s;
        }
      }
      const ax = tx(seed), ay = ty(seed), az = tz(seed);
      const left: number[] = [], members: number[] = [];
      for (const s of rest) {
        if (s === seed) continue;
        const bx = tx(s), by = ty(s), bz = tz(s);
        const k = segmentBlocker(index, ax, ay, az, bx, by, bz, hint);
        if (k >= 0) { hint = k; left.push(s); continue; }
        if (splitters && boxBlocker(splitters, ax, ay, az, bx, by, bz) >= 0) left.push(s);
        else members.push(s);
      }
      // The extra samples: the member farthest from the centre, then the one farthest from both
      const extras: number[] = [];
      const e1 = farthest(members, (s) => dist2(s, seed), apart2);
      if (e1 >= 0) {
        extras.push(e1);
        const e2 = farthest(members, (s) => Math.min(dist2(s, seed), dist2(s, e1)), apart2);
        if (e2 >= 0) extras.push(e2);
      }
      cellKeys.push(base + part);
      cellSample.push(seed);
      cellExtra.push(extras);
      rest = left;
    }
  }

  const cells = cellKeys.length;
  const order = [...Array(cells).keys()].sort((a, b) => cellKeys[a] - cellKeys[b]);
  const keys = new Float64Array(cells);
  const surface = new Float64Array(cells * 3);
  const point = new Float64Array(cells * 3);
  const normal = new Float32Array(cells * 3);
  const extra = new Float64Array(cells * 6);
  const extraNormal = new Float32Array(cells * 6);
  const extraCount = new Uint8Array(cells);
  const cellPart = new Uint16Array(cells);
  const parts = opts.parts ?? [];
  /** The test point of a sample into `out` at `at`: nudged along its normal; a cover closer than twice the nudge pulls it in to half its distance. */
  const testPoint = (s: number, out: Float64Array, at: number): void => {
    const nx = triN[sTri[s] * 3], ny = triN[sTri[s] * 3 + 1], nz = triN[sTri[s] * 3 + 2];
    const x = sX[s], y = sY[s], z = sZ[s];
    let push = nudge;
    const qx = x + nx * BURY_EPS, qy = y + ny * BURY_EPS, qz = z + nz * BURY_EPS;
    const t = firstHitT(index, qx, qy, qz, x + nx * 2 * nudge, y + ny * 2 * nudge, z + nz * 2 * nudge);
    if (t >= 0) push = Math.max(BURY_EPS / 2, Math.min(nudge, (BURY_EPS + t * (2 * nudge - BURY_EPS)) / 2));
    out[at] = x + nx * push; out[at + 1] = y + ny * push; out[at + 2] = z + nz * push;
  };
  order.forEach((slot, id) => {
    keys[id] = cellKeys[slot];
    const s = cellSample[slot];
    const x = sX[s], y = sY[s], z = sZ[s];
    surface[id * 3] = x; surface[id * 3 + 1] = y; surface[id * 3 + 2] = z;
    testPoint(s, point, id * 3);
    normal[id * 3] = triN[sTri[s] * 3]; normal[id * 3 + 1] = triN[sTri[s] * 3 + 1]; normal[id * 3 + 2] = triN[sTri[s] * 3 + 2];
    const ex = cellExtra[slot];
    extraCount[id] = ex.length;
    ex.forEach((e, k) => {
      testPoint(e, extra, id * 6 + k * 3);
      for (let a = 0; a < 3; a++) extraNormal[id * 6 + k * 3 + a] = triN[sTri[e] * 3 + a];
    });
    for (let j = 0; j < parts.length; j++) {
      const { min, max } = parts[j];
      if (x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1] && z >= min[2] && z <= max[2]) {
        cellPart[id] = j + 1;
        break;
      }
    }
  });
  return { size, nudge, count: cells, keys, surface, point, normal, extra, extraNormal, extraCount, cellPart };
}

function before(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  if (Math.abs(ax - bx) > TIE) return ax < bx;
  if (Math.abs(ay - by) > TIE) return ay < by;
  return az < bz - TIE;
}
