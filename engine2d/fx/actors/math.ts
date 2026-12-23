import type { Ease } from '../../../shared/fx/vocab.ts';
import { TAU, clamp01 } from '../code/math.ts';
import type { Point2d } from '../code/types.ts';

/** Pure easing vocabulary mirrored without importing the 3D client. */
export function ease(name: Ease, u: number): number {
  const x = clamp01(u), c1 = 1.70158, c3 = c1 + 1;
  switch (name) {
    case 'in': return x * x;
    case 'out': return 1 - (1 - x) ** 2;
    case 'inOut': return x * x * (3 - 2 * x);
    case 'inBack': return c3 * x ** 3 - c1 * x * x;
    case 'outBack': return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
    case 'outElastic': return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((10 * x - 0.75) * TAU / 3) + 1;
    case 'inExpo': return x === 0 ? 0 : 2 ** (10 * x - 10);
    case 'outExpo': return x === 1 ? 1 : 1 - 2 ** (-10 * x);
    case 'snap': return x <= 0.8 ? 0 : 1 - (1 - (x - 0.8) / 0.2) ** 3;
    default: return x;
  }
}

export function unit(p: Point2d | undefined): Point2d | null {
  if (!p) return null;
  const n = Math.hypot(p.x, p.z);
  return Number.isFinite(n) && n > 1e-8 ? { x: p.x / n, z: p.z / n } : null;
}

export function forward(cast: Point2d | null, facing: number): Point2d {
  return cast ?? { x: Math.sin(facing), z: Math.cos(facing) };
}

/** Same microsecond grid as compileFx, including sums such as 0.2 + 0.1. */
export const seconds = (t: number): number => Math.round(t * 1e6) / 1e6;

export function quadratic(a: Point2d, b: Point2d, c: Point2d, u: number): Point2d {
  const v = 1 - u;
  return { x: v * v * a.x + 2 * v * u * b.x + u * u * c.x,
    z: v * v * a.z + 2 * v * u * b.z + u * u * c.z };
}
