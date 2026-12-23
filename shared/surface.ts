// The surface a figurine stands on: the normal under its feet ("up") and the frame its facing turns in.
// A token without `up` stands on +Y, as every figurine did before; a wall or a ceiling is a GM's placement.
// Pure: no three.js, no DOM, no Node.

import type { Vec3 } from './model.ts';

/** The normal of a floor: what a token without `up` stands on. */
export const UP: Readonly<Vec3> = Object.freeze([0, 1, 0]) as Readonly<Vec3>;
/** A normal whose Y is above this is a floor: the threshold of the ground picker (`pickGround`, `groundBelow`). */
export const FLOOR_Y = 0.55;
/** A unit normal whose Y is this close to 1 is +Y. */
const SAME_UP = 1e-4;
/** Shorter than this, a vector has no direction. */
const TINY = 1e-6;

/** A quaternion as [x, y, z, w]. */
export type Quat = [number, number, number, number];

const round4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

/** The surface normal of a token: a copy of its `up`, or +Y. */
export function upOf(t: { up?: Vec3 }): Vec3 {
  return t.up ? [t.up[0], t.up[1], t.up[2]] : [0, 1, 0];
}

/** Standing on a floor: no `up`, or a normal that looks up as much as the ground picker asks. Walls and ceilings are not. */
export function onFloor(up: Readonly<Vec3> | undefined): boolean {
  return up === undefined || up[1] > FLOOR_Y;
}

/**
 * The direction of `v` as a unit vector rounded to a ten-thousandth, or null for a vector that is not finite or has
 * no length. A vector already of length one (within a thousandth) is only rounded, so a stored normal reads back as it was.
 */
export function unitUp(v: readonly number[]): Vec3 | null {
  if (v.length !== 3 || !v.every((n) => Number.isFinite(n))) return null;
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < TINY) return null;
  const k = Math.abs(len - 1) < 1e-3 ? 1 : 1 / len;
  return [round4(v[0] * k), round4(v[1] * k), round4(v[2] * k)];
}

/** What a token keeps of a normal: undefined for +Y (and for no direction at all), else the unit vector. */
export function storedUp(v: readonly number[] | undefined): Vec3 | undefined {
  if (v === undefined) return undefined;
  const u = unitUp(v);
  if (u === null || 1 - u[1] < SAME_UP) return undefined;
  return u;
}

/** The two stand on the same surface; absent is +Y. */
export function sameUp(a: Readonly<Vec3> | undefined, b: Readonly<Vec3> | undefined): boolean {
  const p = a ?? UP;
  const q = b ?? UP;
  return Math.abs(p[0] - q[0]) < SAME_UP && Math.abs(p[1] - q[1]) < SAME_UP && Math.abs(p[2] - q[2]) < SAME_UP;
}

/**
 * The turn that takes +Y onto the unit normal `up` the short way: the identity on a floor. A ceiling (straight -Y)
 * has no short way; it turns half a round about Z, so a facing of 0 still looks along +Z there.
 */
export function surfaceQuat(up: Readonly<Vec3>): Quat {
  // the shortest arc from a = +Y to b: (a × b, 1 + a·b), normalised; a × b = (bz, 0, -bx)
  const w = 1 + up[1];
  if (w < TINY) return [0, 0, 1, 0];
  const x = up[2];
  const z = -up[0];
  const n = Math.hypot(x, z, w);
  return [x / n + 0, 0, z / n + 0, w / n];
}

/** `v` turned by the unit quaternion `q`. */
export function rotateBy(q: Readonly<Quat>, v: Readonly<Vec3>): Vec3 {
  const [qx, qy, qz, qw] = q;
  // t = 2 (q × v); v' = v + w t + q × t
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
}

/**
 * The frame of a figurine: its normal and its facing in the plane of the surface. `ry` turns about the normal; on a
 * floor forward is (sin ry, 0, cos ry), as the table always had it. This is the `up` and `forward` of the rig contract.
 */
export function surfaceFrame(up: Readonly<Vec3> | undefined, ry: number): { up: Vec3; forward: Vec3 } {
  const u = up ?? UP;
  return { up: [u[0], u[1], u[2]], forward: rotateBy(surfaceQuat(u), [Math.sin(ry), 0, Math.cos(ry)]) };
}
