// Which of the high walls of a raised map stand in the way of the view, pure. The walls of a map are loose lines, with no
// inside and no outside written in the file, so it is told by looking around: a spot with walls nearly all round it is
// in a room.
//
// From above every wall with a room behind it goes down, and the outer walls at the back stay: the plan reads as a model
// of the place with its lid off. From low down, inside a room, the walls stay up but the ones before what the camera
// looks at. A wall that hides a figurine from above goes down whatever lies behind.

import type { Bar } from '../../shared/walls.ts';

export type P3 = readonly [number, number, number];

/** Walls meet when an end lies this near the other's line, metres. */
const MEET = 0.2;
/** No piece shorter than this is cut off a wall, metres. */
const SHORT = 0.4;
/** How far off a wall one looks whether there is a room, metres. */
const BESIDE = 0.6;
const RAYS = 16;
/** So many of the rays that meet a wall make a room: a doorway or a gap leaves some out. */
const ROOM = 12;
/** A wall farther off than this is no wall of the same room, metres. */
const ROOM_FAR = 40;
/** The camera looks from above when it stands this steeply over what it looks at (the sine). */
const ABOVE = Math.sin((28 * Math.PI) / 180);
/** Where a figurine is looked at, metres over its feet. */
const FEET = 0.2;

/** Where the lines `p`–`q` and `r`–`s` cross: the shares of each; null: they run along each other. */
function crossing(px: number, pz: number, qx: number, qz: number, r: readonly [number, number], s: readonly [number, number]): [number, number] | null {
  const [dx, dz, ex, ez] = [qx - px, qz - pz, s[0] - r[0], s[1] - r[1]];
  const den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-9) return null;
  const [fx, fz] = [r[0] - px, r[1] - pz];
  return [(fx * ez - fz * ex) / den, (fx * dz - fz * dx) / den];
}

/** The walls cut where another meets or crosses them: each piece goes down by itself. */
export function pieces(walls: readonly Bar[], others: readonly Bar[] = walls): Bar[] {
  const out: Bar[] = [];
  for (const w of walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (len < 1e-6) continue;
    const cuts = [0, len];
    for (const o of others) {
      if (o === w) continue;
      const hit = crossing(w.a[0], w.a[1], w.b[0], w.b[1], o.a, o.b);
      if (hit === null) continue;
      const over = MEET / Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]);
      if (hit[1] < -over || hit[1] > 1 + over) continue;
      if (hit[0] > 0 && hit[0] < 1) cuts.push(hit[0] * len);
    }
    cuts.sort((p, q) => p - q);
    const at = (t: number): [number, number] => [w.a[0] + ((w.b[0] - w.a[0]) * t) / len, w.a[1] + ((w.b[1] - w.a[1]) * t) / len];
    let from = 0;
    for (const t of cuts) {
      if (t - from < SHORT || (t < len && len - t < SHORT)) continue;
      out.push({ a: at(from), b: at(t) });
      from = t;
    }
    if (from === 0) out.push({ a: at(0), b: at(len) });
  }
  return out;
}

/** Whether a spot of the floor has walls nearly all round it. */
export function inRoom(x: number, z: number, walls: readonly Bar[]): boolean {
  let hits = 0;
  for (let i = 0; i < RAYS; i++) {
    // off the axes: the rays along a wall of the map would run in it
    const a = ((i + 0.37) * 2 * Math.PI) / RAYS;
    const [qx, qz] = [x + Math.cos(a) * ROOM_FAR, z + Math.sin(a) * ROOM_FAR];
    if (walls.some((w) => {
      const hit = crossing(x, z, qx, qz, w.a, w.b);
      return hit !== null && hit[0] > 0 && hit[0] < 1 && hit[1] >= 0 && hit[1] <= 1;
    })) hits++;
    else if (i + 1 - hits > RAYS - ROOM) return false;
  }
  return hits >= ROOM;
}

/** A piece of a wall that may go down. */
export interface Screen extends Bar {
  /** Metres. */
  high: number;
  /** Whether a room lies on the side its normal `(-uz, ux)` looks to, and on the other. */
  rooms: readonly [boolean, boolean];
}

export function screenOf(bar: Bar, high: number, walls: readonly Bar[]): Screen {
  const len = Math.hypot(bar.b[0] - bar.a[0], bar.b[1] - bar.a[1]) || 1;
  const [nx, nz] = [-(bar.b[1] - bar.a[1]) / len, (bar.b[0] - bar.a[0]) / len];
  const room = (side: number): boolean => [0.5, 0.2, 0.8].some((t) =>
    inRoom(bar.a[0] + (bar.b[0] - bar.a[0]) * t + nx * side * BESIDE, bar.a[1] + (bar.b[1] - bar.a[1]) * t + nz * side * BESIDE, walls));
  return { a: bar.a, b: bar.b, high, rooms: [room(1), room(-1)] };
}

/** Whether the piece stands between the eye and a spot, high enough to hide it. */
export function hides(s: Screen, eye: P3, spot: P3): boolean {
  const hit = crossing(eye[0], eye[2], spot[0], spot[2], s.a, s.b);
  if (hit === null || hit[0] <= 0 || hit[0] >= 1 || hit[1] < 0 || hit[1] > 1) return false;
  return eye[1] + (spot[1] - eye[1]) * hit[0] < s.high;
}

export interface Look {
  eye: P3;
  /** What the camera looks at. */
  target: P3;
  /** The feet of the figurines the page shows. */
  feet: readonly P3[];
}

/** Whether the piece goes down for this look. */
export function inTheWay(s: Screen, { eye, target, feet }: Look): boolean {
  const lift = (p: P3): P3 => [p[0], p[1] + FEET, p[2]];
  if (hides(s, eye, lift(target))) return true;
  const away = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
  if (eye[1] - target[1] < away * ABOVE) return false;
  const side = -(s.b[1] - s.a[1]) * (eye[0] - s.a[0]) + (s.b[0] - s.a[0]) * (eye[2] - s.a[1]);
  if (s.rooms[side > 0 ? 1 : 0]) return true;
  return feet.some((p) => hides(s, eye, lift(p)));
}
