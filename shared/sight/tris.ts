// Static sight triangles in a BVH and the segment queries over them: any hit (does something cut the segment)
// and the facing of the first hit. Triangles block from both sides; winding only names their front.

import { buildBvh } from './bvh.ts';
import type { Bvh } from './bvh.ts';

export interface TriangleIndex {
  readonly count: number;
  readonly bvh: Bvh;
  /** Nine numbers per triangle in leaf order: vertex a, edge a→b, edge a→c. Slot k is `bvh.order[k]`'s place. */
  readonly tri: Float64Array;
  /** The input index of the triangle in each slot. */
  readonly source: Uint32Array;
}

/** Metres added around every triangle's box. */
const PAD = 1e-5;

/** Indexes triangles given as nine floats each (three vertices, world metres). */
export function indexTriangles(positions: Float32Array | Float64Array): TriangleIndex {
  const count = Math.floor(positions.length / 9);
  const bounds = new Float64Array(count * 6);
  for (let i = 0; i < count; i++) {
    const p = i * 9, o = i * 6;
    for (let a = 0; a < 3; a++) {
      const v0 = positions[p + a], v1 = positions[p + 3 + a], v2 = positions[p + 6 + a];
      // Padded, so that a segment running in a box's face plane (a zero direction component) stays inside it
      bounds[o + a] = Math.min(v0, v1, v2) - PAD;
      bounds[o + 3 + a] = Math.max(v0, v1, v2) + PAD;
    }
  }
  const bvh = buildBvh(bounds, 4);
  const tri = new Float64Array(count * 9);
  const source = new Uint32Array(count);
  for (let k = 0; k < count; k++) {
    const i = bvh.order[k];
    source[k] = i;
    const p = i * 9, o = k * 9;
    tri[o] = positions[p]; tri[o + 1] = positions[p + 1]; tri[o + 2] = positions[p + 2];
    tri[o + 3] = positions[p + 3] - positions[p];
    tri[o + 4] = positions[p + 4] - positions[p + 1];
    tri[o + 5] = positions[p + 5] - positions[p + 2];
    tri[o + 6] = positions[p + 6] - positions[p];
    tri[o + 7] = positions[p + 7] - positions[p + 1];
    tri[o + 8] = positions[p + 8] - positions[p + 2];
  }
  return { count, bvh, tri, source };
}

/** Traversal stack, shared by the queries of this module (depth ≤ 64, single-threaded; a worker has its own copy). */
const stack = new Int32Array(256);
/**
 * Barycentric slack on the blocking side: a segment through an edge or a vertex counts as cut even when rounding
 * puts it a hair outside, so no segment slips through the seam between two triangles.
 */
const EDGE_EPS = 1e-9;

/**
 * Parameter t in (0, 1) where the segment a + t·d cuts triangle slot k, or -1. Both faces count, edges and vertices
 * count (with a slack of EDGE_EPS); a segment lying in the triangle's plane does not cut it.
 */
function cut(tri: Float64Array, k: number, ax: number, ay: number, az: number, dx: number, dy: number, dz: number): number {
  const o = k * 9;
  const e1x = tri[o + 3], e1y = tri[o + 4], e1z = tri[o + 5];
  const e2x = tri[o + 6], e2y = tri[o + 7], e2z = tri[o + 8];
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (det > -1e-12 && det < 1e-12) return -1;
  const inv = 1 / det;
  const tx = ax - tri[o], ty = ay - tri[o + 1], tz = az - tri[o + 2];
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < -EDGE_EPS || u > 1 + EDGE_EPS) return -1;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -EDGE_EPS || u + v > 1 + EDGE_EPS) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 0 && t < 1 ? t : -1;
}

/** Does triangle slot k cut the open segment a→b? */
export function cutsTriangle(
  index: TriangleIndex, k: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
): boolean {
  return cut(index.tri, k, ax, ay, az, bx - ax, by - ay, bz - az) >= 0;
}

/**
 * A triangle slot that cuts the open segment a→b, or -1 when the segment is clear. `hint` (a slot from an earlier
 * call, or -1) is tried first: neighbouring segments are usually blocked by the same triangle.
 */
export function segmentBlocker(
  index: TriangleIndex, ax: number, ay: number, az: number, bx: number, by: number, bz: number, hint: number,
): number {
  if (index.count === 0) return -1;
  const { tri } = index;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  if (hint >= 0 && cut(tri, hint, ax, ay, az, dx, dy, dz) >= 0) return hint;
  const { box, first, count, axis } = index.bvh;
  const ix = dx !== 0 ? 1 / dx : 1e300, iy = dy !== 0 ? 1 / dy : 1e300, iz = dz !== 0 ? 1 / dz : 1e300;
  // Offsets of the near and far planes of a box along each axis
  const nx = ix >= 0 ? 0 : 3, ny = iy >= 0 ? 1 : 4, nz = iz >= 0 ? 2 : 5;
  const fx = 3 - nx, fy = 5 - ny, fz = 7 - nz;
  const neg = [dx < 0, dy < 0, dz < 0];
  let sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    const node = stack[--sp];
    const b = node * 6;
    let t0 = (box[b + nx] - ax) * ix, t1 = (box[b + fx] - ax) * ix;
    const ty0 = (box[b + ny] - ay) * iy, ty1 = (box[b + fy] - ay) * iy;
    if (ty0 > t0) t0 = ty0;
    if (ty1 < t1) t1 = ty1;
    const tz0 = (box[b + nz] - az) * iz, tz1 = (box[b + fz] - az) * iz;
    if (tz0 > t0) t0 = tz0;
    if (tz1 < t1) t1 = tz1;
    if (t0 > t1 || t1 < 0 || t0 > 1) continue;
    const n = count[node];
    if (n > 0) {
      const f = first[node];
      for (let k = f; k < f + n; k++) {
        if (cut(tri, k, ax, ay, az, dx, dy, dz) >= 0) return k;
      }
    } else {
      const left = first[node];
      // Near child last on the stack, so it is visited first
      if (neg[axis[node]]) {
        stack[sp++] = left;
        stack[sp++] = left + 1;
      } else {
        stack[sp++] = left + 1;
        stack[sp++] = left;
      }
    }
  }
  return -1;
}

/** The parameter t in (0, 1) of the nearest triangle cutting the segment a→b, or -1 when it is clear. */
export function firstHitT(
  index: TriangleIndex, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
): number {
  if (index.count === 0) return -1;
  const { tri } = index;
  const { box, first, count, axis } = index.bvh;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const ix = dx !== 0 ? 1 / dx : 1e300, iy = dy !== 0 ? 1 / dy : 1e300, iz = dz !== 0 ? 1 / dz : 1e300;
  const nx = ix >= 0 ? 0 : 3, ny = iy >= 0 ? 1 : 4, nz = iz >= 0 ? 2 : 5;
  const fx = 3 - nx, fy = 5 - ny, fz = 7 - nz;
  const neg = [dx < 0, dy < 0, dz < 0];
  let best = 1;
  let sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    const node = stack[--sp];
    const b = node * 6;
    let t0 = (box[b + nx] - ax) * ix, t1 = (box[b + fx] - ax) * ix;
    const ty0 = (box[b + ny] - ay) * iy, ty1 = (box[b + fy] - ay) * iy;
    if (ty0 > t0) t0 = ty0;
    if (ty1 < t1) t1 = ty1;
    const tz0 = (box[b + nz] - az) * iz, tz1 = (box[b + fz] - az) * iz;
    if (tz0 > t0) t0 = tz0;
    if (tz1 < t1) t1 = tz1;
    if (t0 > t1 || t1 < 0 || t0 > best) continue;
    const n = count[node];
    if (n > 0) {
      const f = first[node];
      for (let k = f; k < f + n; k++) {
        const t = cut(tri, k, ax, ay, az, dx, dy, dz);
        if (t >= 0 && t < best) best = t;
      }
    } else {
      const left = first[node];
      if (neg[axis[node]]) {
        stack[sp++] = left;
        stack[sp++] = left + 1;
      } else {
        stack[sp++] = left + 1;
        stack[sp++] = left;
      }
    }
  }
  return best < 1 ? best : -1;
}

/**
 * The facing of the first triangle the segment a→b cuts: 1 its front (normal against the segment), -1 its back,
 * 0 nothing. A front and a back face at the same place (a two-sided plane) count as a front.
 */
export function firstHitFacing(
  index: TriangleIndex, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
): -1 | 0 | 1 {
  if (index.count === 0) return 0;
  const { tri } = index;
  const { box, first, count, axis } = index.bvh;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const ix = dx !== 0 ? 1 / dx : 1e300, iy = dy !== 0 ? 1 / dy : 1e300, iz = dz !== 0 ? 1 / dz : 1e300;
  const nx = ix >= 0 ? 0 : 3, ny = iy >= 0 ? 1 : 4, nz = iz >= 0 ? 2 : 5;
  const fx = 3 - nx, fy = 5 - ny, fz = 7 - nz;
  const neg = [dx < 0, dy < 0, dz < 0];
  const tie = 1e-7;
  let best = Infinity, facing: -1 | 0 | 1 = 0;
  let sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    const node = stack[--sp];
    const b = node * 6;
    let t0 = (box[b + nx] - ax) * ix, t1 = (box[b + fx] - ax) * ix;
    const ty0 = (box[b + ny] - ay) * iy, ty1 = (box[b + fy] - ay) * iy;
    if (ty0 > t0) t0 = ty0;
    if (ty1 < t1) t1 = ty1;
    const tz0 = (box[b + nz] - az) * iz, tz1 = (box[b + fz] - az) * iz;
    if (tz0 > t0) t0 = tz0;
    if (tz1 < t1) t1 = tz1;
    if (t0 > t1 || t1 < 0 || t0 > 1 || t0 > best + tie) continue;
    const n = count[node];
    if (n > 0) {
      const f = first[node];
      for (let k = f; k < f + n; k++) {
        const t = cut(tri, k, ax, ay, az, dx, dy, dz);
        if (t < 0 || t > best + tie) continue;
        const o = k * 9;
        // Normal e1 × e2 against the direction
        const nnx = tri[o + 4] * tri[o + 8] - tri[o + 5] * tri[o + 7];
        const nny = tri[o + 5] * tri[o + 6] - tri[o + 3] * tri[o + 8];
        const nnz = tri[o + 3] * tri[o + 7] - tri[o + 4] * tri[o + 6];
        const face: -1 | 1 = nnx * dx + nny * dy + nnz * dz < 0 ? 1 : -1;
        if (t < best - tie) {
          best = t;
          facing = face;
        } else {
          if (t < best) best = t;
          if (face === 1) facing = 1;
        }
      }
    } else {
      const left = first[node];
      if (neg[axis[node]]) {
        stack[sp++] = left;
        stack[sp++] = left + 1;
      } else {
        stack[sp++] = left + 1;
        stack[sp++] = left;
      }
    }
  }
  return facing;
}
