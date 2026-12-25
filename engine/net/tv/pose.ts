// How the camera of a 3D scene stands on a screen for a television (screen.ts) so that everybody it follows is in the
// picture, seen from the side the camera already looks from. Pure.

import type { Vec3 } from '../../../shared/model.ts';

/** The figurines stand inside this share of the screen when the pose is chosen, and may walk to the second one before it moves. */
const CHOSEN = 0.62;
const KEPT = 0.84;
/** A camera this many times farther than it needs to be comes nearer. */
const TOO_FAR = 1.7;
/** Metres round every figurine; the least and the greatest distance of the camera. */
const AROUND_M = 1.5;
const NEAREST_M = 13;
const FARTHEST_M = 140;

const middle = (list: readonly number[]): number => (Math.min(...list) + Math.max(...list)) / 2;

export interface Pose { position: Vec3; target: Vec3 }
/** What of a 3D camera the framing needs: the vertical field of view in radians, width over height. */
export interface Lens { fov: number; aspect: number }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** The camera's right and up when it looks along `f`, which is never straight down. */
function axes(f: Vec3): { right: Vec3; up: Vec3 } {
  const right = unit([-f[2], 0, f[0]]);
  return { right, up: [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]] };
}

/** The side to look from: as `from` stands round the scene, between 42° and 62° over the floor, so that walls hide little. */
export function tvSide(from: Pose): Vec3 {
  const d = sub(from.position, from.target);
  const flat = Math.hypot(d[0], d[2]);
  const [x, z] = flat < 0.01 ? [0, 1] : [d[0] / flat, d[2] / flat];
  const tilt = Math.min(Math.max(Math.atan2(d[1], flat), 42 * Math.PI / 180), 62 * Math.PI / 180);
  return [x * Math.cos(tilt), Math.sin(tilt), z * Math.cos(tilt)];
}

/** The pose that holds all the points, seen from `side` (tvSide). */
export function framePose(points: readonly Vec3[], side: Vec3, lens: Lens): Pose {
  const target: Vec3 = [middle(points.map((p) => p[0])), middle(points.map((p) => p[1])) + 0.8, middle(points.map((p) => p[2]))];
  const ahead: Vec3 = [-side[0], -side[1], -side[2]];
  const { right, up } = axes(ahead);
  const high = Math.tan(lens.fov / 2) * CHOSEN;
  const wide = high * lens.aspect;
  let far = NEAREST_M;
  for (const p of points) {
    const d = sub(p, target);
    far = Math.max(far, Math.max((Math.abs(dot(d, right)) + AROUND_M) / wide, (Math.abs(dot(d, up)) + AROUND_M) / high) - dot(d, ahead));
  }
  far = Math.min(far, FARTHEST_M);
  return { position: [target[0] + side[0] * far, target[1] + side[1] * far, target[2] + side[2] * far], target };
}

export function keepsPose(now: Pose, points: readonly Vec3[], side: Vec3, lens: Lens): boolean {
  const look = sub(now.target, now.position);
  const far = Math.hypot(...look);
  if (far < 0.01) return false;
  const want = framePose(points, side, lens);
  if (far / Math.hypot(...sub(want.target, want.position)) > TOO_FAR) return false;
  const ahead = unit(look);
  // looked straight down at, the side is anybody's
  if (Math.abs(ahead[1]) > 0.999) return false;
  const { right, up } = axes(ahead);
  const high = Math.tan(lens.fov / 2) * KEPT;
  return points.every((p) => {
    const d = sub([p[0], p[1] + 0.8, p[2]], now.position);
    const deep = dot(d, ahead);
    return deep > 0 && Math.abs(dot(d, up)) <= deep * high && Math.abs(dot(d, right)) <= deep * high * lens.aspect;
  });
}
