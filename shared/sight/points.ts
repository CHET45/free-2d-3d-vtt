// Where sight starts and what it looks for: a character's eye, a token's sample points, an object's sample points.

import type { Vec3 } from '../model.ts';
import type { SightBox } from './boxes.ts';

/** Metres from the feet to the eyes of a standing character. */
export const EYE_HEIGHT = 1.6;
/** Metres from the feet to the top of a figure, when its own height is unknown. */
export const FIGURE_HEIGHT = 1.8;
export const UP: Vec3 = [0, 1, 0];

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : UP;
}

function along(p: Vec3, dir: Vec3, d: number): Vec3 {
  return [p[0] + dir[0] * d, p[1] + dir[1] * d, p[2] + dir[2] * d];
}

/** The eye of a character standing at `feet` on a surface whose outward normal is `up` (a wall, a ceiling). */
export function eyePoint(feet: Vec3, opts: { up?: Vec3; height?: number } = {}): Vec3 {
  return along(feet, unit(opts.up ?? UP), opts.height ?? EYE_HEIGHT);
}

/** A token is seen when any of these is: 0.2 m above the feet, the chest, the head. */
export function tokenPoints(feet: Vec3, opts: { up?: Vec3; height?: number } = {}): Vec3[] {
  const up = unit(opts.up ?? UP);
  const h = opts.height ?? FIGURE_HEIGHT;
  return [along(feet, up, Math.min(0.2, h / 2)), along(feet, up, 0.7 * h), along(feet, up, 0.95 * h)];
}

/**
 * An object is seen when any of these is: its centre and its eight corners, each pulled 2 cm inwards (at most a
 * quarter of the size), so that a box standing on a floor or against a wall has its corners off that surface.
 */
export function boxPoints(box: SightBox, inset = 0.02): Vec3[] {
  const r = ((box.yaw ?? 0) * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  const [cx, cy, cz] = box.center;
  const h = box.half.map((v) => Math.max(0, v - Math.min(inset, v / 2)));
  const out: Vec3[] = [[cx, cy, cz]];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * h[0], ly = sy * h[1], lz = sz * h[2];
        out.push([cx + c * lx + s * lz, cy + ly, cz - s * lx + c * lz]);
      }
    }
  }
  return out;
}
