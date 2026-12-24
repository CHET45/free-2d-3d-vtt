// Dynamic occluders: oriented boxes (closed doors, cages, fallen shelves) that change without rebuilding the static
// triangles. A box blocks every segment that passes through its inside or touches it.

import type { Vec3 } from '../model.ts';
import { buildBvh } from './bvh.ts';
import type { Bvh } from './bvh.ts';

/**
 * An oriented box in world metres: centre, half sizes along its own axes, yaw about +Y in degrees (three.js
 * rotation.y). Yaw only: a tilted piece (a slanted hatch, a leaning shelf) needs its box to enclose it upright.
 * A door's box must fill its frame: a box narrower than the opening leaves a real gap that sight passes through.
 */
export interface SightBox {
  id: string;
  center: Vec3;
  half: Vec3;
  yaw?: number;
}

export interface OccluderSet {
  readonly count: number;
  readonly ids: readonly string[];
  /** Eight numbers per box: centre x, y, z, half x, y, z, cos(yaw), sin(yaw). */
  readonly data: Float64Array;
  readonly bvh: Bvh;
}

export function buildOccluders(list: readonly SightBox[]): OccluderSet {
  const count = list.length;
  const data = new Float64Array(count * 8);
  const bounds = new Float64Array(count * 6);
  list.forEach((b, i) => {
    const r = ((b.yaw ?? 0) * Math.PI) / 180;
    const c = Math.cos(r), s = Math.sin(r);
    const [hx, hy, hz] = b.half;
    data.set([b.center[0], b.center[1], b.center[2], hx, hy, hz, c, s], i * 8);
    // World extent of the turned box
    const ex = Math.abs(c) * hx + Math.abs(s) * hz, ez = Math.abs(s) * hx + Math.abs(c) * hz;
    const pad = 1e-6;
    bounds.set([b.center[0] - ex - pad, b.center[1] - hy - pad, b.center[2] - ez - pad,
      b.center[0] + ex + pad, b.center[1] + hy + pad, b.center[2] + ez + pad], i * 6);
  });
  return { count, ids: list.map((b) => b.id), data, bvh: buildBvh(bounds, 2) };
}

/** Entry parameter t in [0, 1] of the segment a→b into box i (0 when a is inside), or -1 when it misses. */
function entry(data: Float64Array, i: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const o = i * 8;
  const c = data[o + 6], s = data[o + 7];
  // Into the box's frame: local = Rᵀ (p − centre), R the rotation about +Y
  const px = ax - data[o], py = ay - data[o + 1], pz = az - data[o + 2];
  const qx = bx - data[o], qy = by - data[o + 1], qz = bz - data[o + 2];
  const lax = c * px - s * pz, laz = s * px + c * pz;
  const lbx = c * qx - s * qz, lbz = s * qx + c * qz;
  let t0 = 0, t1 = 1;
  // The three slabs |p + t·d| ≤ h, one after another
  for (let a = 0; a < 3; a++) {
    const p = a === 0 ? lax : a === 1 ? py : laz;
    const d = a === 0 ? lbx - lax : a === 1 ? qy - py : lbz - laz;
    const h = data[o + 3 + a];
    if (d === 0) {
      if (p < -h || p > h) return -1;
      continue;
    }
    let u = (-h - p) / d, v = (h - p) / d;
    if (u > v) { const t = u; u = v; v = t; }
    if (u > t0) t0 = u;
    if (v < t1) t1 = v;
    if (t0 > t1) return -1;
  }
  return t0;
}

/** Is the point inside (or on) any box? */
export function insideBoxes(set: OccluderSet, x: number, y: number, z: number): boolean {
  for (let i = 0; i < set.count; i++) if (entry(set.data, i, x, y, z, x, y, z) >= 0) return true;
  return false;
}

/** The smallest entry parameter of the segment a→b into any box, or -1. */
export function boxEntry(set: OccluderSet, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  let best = -1;
  for (let i = 0; i < set.count; i++) {
    const t = entry(set.data, i, ax, ay, az, bx, by, bz);
    if (t >= 0 && (best < 0 || t < best)) best = t;
  }
  return best;
}

/** Traversal stack, shared by the queries of this module (single-threaded; a worker has its own copy). */
const stack = new Int32Array(256);

/**
 * The index of a box the segment a→b passes through, or -1. `ignore` names a box that never blocks (the target's
 * own box when looking at an object), `also` another (the lamp's that lights it).
 */
export function boxBlocker(
  set: OccluderSet, ax: number, ay: number, az: number, bx: number, by: number, bz: number, ignore?: string, also?: string,
): number {
  if (set.count === 0) return -1;
  const { box, first, count } = set.bvh;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const ix = dx !== 0 ? 1 / dx : 1e300, iy = dy !== 0 ? 1 / dy : 1e300, iz = dz !== 0 ? 1 / dz : 1e300;
  let sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    const node = stack[--sp];
    const b = node * 6;
    let t0 = (box[b] - ax) * ix, t1 = (box[b + 3] - ax) * ix;
    if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
    let u0 = (box[b + 1] - ay) * iy, u1 = (box[b + 4] - ay) * iy;
    if (u0 > u1) { const t = u0; u0 = u1; u1 = t; }
    if (u0 > t0) t0 = u0;
    if (u1 < t1) t1 = u1;
    u0 = (box[b + 2] - az) * iz; u1 = (box[b + 5] - az) * iz;
    if (u0 > u1) { const t = u0; u0 = u1; u1 = t; }
    if (u0 > t0) t0 = u0;
    if (u1 < t1) t1 = u1;
    if (t0 > t1 || t1 < 0 || t0 > 1) continue;
    const n = count[node];
    if (n > 0) {
      for (let k = first[node]; k < first[node] + n; k++) {
        const i = set.bvh.order[k];
        if (ignore !== undefined && set.ids[i] === ignore) continue;
        if (also !== undefined && set.ids[i] === also) continue;
        if (entry(set.data, i, ax, ay, az, bx, by, bz) >= 0) return i;
      }
    } else {
      stack[sp++] = first[node];
      stack[sp++] = first[node] + 1;
    }
  }
  return -1;
}
