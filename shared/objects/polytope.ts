// Convex solids for the pieces of a break: a box, its cut by a plane, its volume, centroid and widths, and whether it
// fits the limits of a wreck piece. Pure: no three, no DOM, no Node.

import { LIMITS } from '../limits.ts';
import type { Vec3 } from '../model.ts';

/** A convex solid: points in metres; faces as loops of point indexes, counter-clockwise seen from outside. */
export interface Poly { p: Vec3[]; f: number[][] }

/** The longest loop of one face a piece may have (the request reader's bound). */
export const FACE_LOOP_MAX = 12;

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l < 1e-12 ? [0, 1, 0] : [a[0] / l, a[1] / l, a[2] / l];
};

/** The box of these half sizes around `c` (default the origin), its axes the world's. */
export function boxPoly(half: Vec3, c: Vec3 = [0, 0, 0]): Poly {
  const p: Vec3[] = [];
  for (let k = 0; k < 8; k++) {
    p.push([c[0] + (k & 1 ? half[0] : -half[0]), c[1] + (k & 2 ? half[1] : -half[1]), c[2] + (k & 4 ? half[2] : -half[2])]);
  }
  // corner k: bit 0 is x, bit 1 y, bit 2 z
  const f = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]];
  return { p, f };
}

/** Points that are no further apart than this are one point of a cut. */
const EPS = 1e-7;

/**
 * Both sides of a solid cut by the plane n·x = d: [below (n·x ≤ d), above]; null for a side with no volume. The cut face
 * closes each side. `n` need not be a unit vector.
 */
export function splitPoly(poly: Poly, n: Vec3, d: number): [Poly | null, Poly | null] {
  const l = Math.hypot(n[0], n[1], n[2]);
  const u: Vec3 = [n[0] / l, n[1] / l, n[2] / l];
  const dd = d / l;
  const s = poly.p.map((q) => dot(u, q) - dd);
  const side = s.map((x) => (x > EPS ? 1 : x < -EPS ? -1 : 0));
  if (side.every((x) => x <= 0)) return [poly, null];
  if (side.every((x) => x >= 0)) return [null, poly];
  const pts: Vec3[] = poly.p.map((q) => [q[0], q[1], q[2]]);
  const cutAt = new Map<string, number>();
  const edgePoint = (a: number, b: number): number => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    let i = cutAt.get(key);
    if (i === undefined) {
      const t = s[a] / (s[a] - s[b]);
      const pa = poly.p[a];
      const pb = poly.p[b];
      i = pts.push([pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t]) - 1;
      cutAt.set(key, i);
    }
    return i;
  };
  const below: number[][] = [];
  const above: number[][] = [];
  const onPlane = new Set<number>();
  poly.p.forEach((_q, i) => {
    if (side[i] === 0) onPlane.add(i);
  });
  for (const face of poly.f) {
    const lo: number[] = [];
    const hi: number[] = [];
    for (let k = 0; k < face.length; k++) {
      const a = face[k];
      const b = face[(k + 1) % face.length];
      if (side[a] <= 0) lo.push(a);
      if (side[a] >= 0) hi.push(a);
      if (side[a] * side[b] < 0) {
        const m = edgePoint(a, b);
        onPlane.add(m);
        lo.push(m);
        hi.push(m);
      }
    }
    if (lo.length >= 3 && face.some((i) => side[i] < 0)) below.push(lo);
    if (hi.length >= 3 && face.some((i) => side[i] > 0)) above.push(hi);
  }
  // the cut face: the points on the plane in order about their middle, counter-clockwise seen from +n for the side below
  const ring = [...onPlane];
  const mid = ring.reduce<Vec3>((m, i) => add(m, scale(pts[i], 1 / ring.length)), [0, 0, 0]);
  const ax = Math.abs(u[0]) < 0.9 ? ([1, 0, 0] as Vec3) : ([0, 1, 0] as Vec3);
  const e1 = norm(cross(ax, u));
  const e2 = cross(u, e1);
  ring.sort((a, b) => {
    const qa = sub(pts[a], mid);
    const qb = sub(pts[b], mid);
    return Math.atan2(dot(qa, e2), dot(qa, e1)) - Math.atan2(dot(qb, e2), dot(qb, e1));
  });
  if (ring.length >= 3) {
    below.push(ring);
    above.push([...ring].reverse());
  }
  const lo = compact(pts, below);
  const hi = compact(pts, above);
  return [lo && volumeOf(lo) > 1e-12 ? lo : null, hi && volumeOf(hi) > 1e-12 ? hi : null];
}

/** The points the faces use, renumbered. */
function compact(pts: Vec3[], faces: number[][]): Poly | null {
  if (faces.length < 4) return null;
  const map = new Map<number, number>();
  const p: Vec3[] = [];
  const f = faces.map((face) => face.map((i) => {
    let j = map.get(i);
    if (j === undefined) {
      j = p.push(pts[i]) - 1;
      map.set(i, j);
    }
    return j;
  }));
  return { p, f };
}

/** Signed volume; positive for faces counter-clockwise from outside. */
export function volumeOf(poly: Poly): number {
  const o = poly.p[0];
  let v = 0;
  for (const face of poly.f) {
    const a = sub(poly.p[face[0]], o);
    for (let k = 1; k + 1 < face.length; k++) v += dot(a, cross(sub(poly.p[face[k]], o), sub(poly.p[face[k + 1]], o)));
  }
  return v / 6;
}

/** The centre of mass of the solid. */
export function centroidOf(poly: Poly): Vec3 {
  const o = poly.p[0];
  let vol = 0;
  let c: Vec3 = [0, 0, 0];
  for (const face of poly.f) {
    const a = poly.p[face[0]];
    for (let k = 1; k + 1 < face.length; k++) {
      const b = poly.p[face[k]];
      const e = poly.p[face[k + 1]];
      const v = dot(sub(a, o), cross(sub(b, o), sub(e, o)));
      vol += v;
      c = add(c, scale([o[0] + a[0] + b[0] + e[0], o[1] + a[1] + b[1] + e[1], o[2] + a[2] + b[2] + e[2]], v / 4));
    }
  }
  if (Math.abs(vol) < 1e-15) return poly.p.reduce<Vec3>((m, q) => add(m, scale(q, 1 / poly.p.length)), [0, 0, 0]);
  return scale(c, 1 / vol);
}

/** The extent of the solid along a unit direction. */
export function widthAlong(poly: Poly, u: Vec3): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const q of poly.p) {
    const x = dot(u, q);
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  return hi - lo;
}

/** The outward unit normal and the area of a face. */
export function faceNormal(poly: Poly, face: number[]): { n: Vec3; area: number } {
  let acc: Vec3 = [0, 0, 0];
  const a = poly.p[face[0]];
  for (let k = 1; k + 1 < face.length; k++) acc = add(acc, cross(sub(poly.p[face[k]], a), sub(poly.p[face[k + 1]], a)));
  const l = Math.hypot(acc[0], acc[1], acc[2]);
  return { n: l < 1e-15 ? [0, 1, 0] : scale(acc, 1 / l), area: l / 2 };
}

/** The smallest width over the face normals: how thin the solid is. */
export function thinnest(poly: Poly): number {
  let w = Infinity;
  for (const face of poly.f) w = Math.min(w, widthAlong(poly, faceNormal(poly, face).n));
  return w;
}

/** Whether a piece of this solid fits a wreck: 4..pieceVerts points, 4..pieceFaces faces, every loop 3..12. */
export function fitsPiece(poly: Poly): boolean {
  return poly.p.length >= 4 && poly.p.length <= LIMITS.pieceVerts && poly.f.length >= 4 && poly.f.length <= LIMITS.pieceFaces
    && poly.f.every((face) => face.length >= 3 && face.length <= FACE_LOOP_MAX);
}

/**
 * Whether a solid keeps its shape when its points are rounded to whole millimetres: no edge shorter than 4 mm and no
 * face narrower than about 3 mm (twice its area over its perimeter), so no face turns over.
 */
export function wellShaped(poly: Poly): boolean {
  for (const face of poly.f) {
    let perimeter = 0;
    for (let k = 0; k < face.length; k++) {
      const e = Math.hypot(...sub(poly.p[face[(k + 1) % face.length]], poly.p[face[k]]));
      if (e < 0.004) return false;
      perimeter += e;
    }
    if ((2 * faceNormal(poly, face).area) / perimeter < 0.003) return false;
  }
  return true;
}

/** The same solid moved by `t`. */
export function movePoly(poly: Poly, t: Vec3): Poly {
  return { p: poly.p.map((q) => add(q, t)), f: poly.f.map((face) => [...face]) };
}
