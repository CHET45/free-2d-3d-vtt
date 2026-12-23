// A stroke drawn by hand before it goes to the server: which spots of the hand's way are kept, and how it is thinned to
// what one line may hold. The brush of the fog and the pencil. Pure.

import { LIMITS } from './limits.ts';
import type { Vec2 } from './model.ts';
import type { SketchPoint } from './sketch.ts';

/** A brush point while the stroke is drawn: kept when it is far enough from the last kept one (a share of the radius). */
export function strokeStep(points: SketchPoint[], p: SketchPoint, r: number): boolean {
  const last = points[points.length - 1];
  if (last && Math.hypot(p[0] - last[0], p[1] - last[1], (p[2] ?? 0) - (last[2] ?? 0)) < Math.max(0.02, r * 0.2)) return false;
  points.push(p);
  return true;
}

/** To the stretch from `a` to `b`, not the line past its ends: a stroke that turns back keeps its far point. */
function apart(p: SketchPoint, a: SketchPoint, b: SketchPoint): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  const [y, ya, yb] = [p[2] ?? 0, a[2] ?? 0, b[2] ?? 0];
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz, y - ya - t * (yb - ya));
}

/** Ramer–Douglas–Peucker: the points that keep the line within `eps` of the original. */
function simplify(points: readonly SketchPoint[], eps: number): SketchPoint[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop()!;
    let worst = -1;
    let far = 0;
    for (let i = i0 + 1; i < i1; i++) {
      const d = apart(points[i], points[i0], points[i1]);
      if (d > far) {
        far = d;
        worst = i;
      }
    }
    if (worst >= 0 && far > eps) {
      keep[worst] = 1;
      stack.push([i0, worst], [worst, i1]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

const round = (v: number): number => Math.round(v * 1000) / 1000;

/** The thinned line strays from the drawn one by at most this share of the brush radius. */
export const THIN_MAX = 0.25;

/**
 * A finished stroke as it goes to the server: thinned within a tenth of its radius, coarser up to THIN_MAX of it, and
 * rounded to millimetres; the ends are always kept. A stroke that still holds more than `max` points goes as several
 * actions in a row, each part starting where the last one ended.
 */
export function thinStroke<P extends SketchPoint = Vec2>(points: readonly P[], r: number, max: number = LIMITS.maskActionPoints): P[][] {
  const cap = Math.max(0.005, r * THIN_MAX);
  let eps = Math.min(cap, Math.max(0.005, r * 0.1));
  let out = simplify(points, eps);
  while (out.length > max && eps < cap) {
    eps = Math.min(cap, eps * 2);
    out = simplify(out, eps);
  }
  const line = out.map((p) => (p[2] === undefined ? [round(p[0]), round(p[1])] : [round(p[0]), round(p[1]), round(p[2])]) as P);
  if (line.length <= max) return [line];
  const parts: P[][] = [];
  const step = Math.max(1, max - 1);
  for (let i = 0; i < line.length - 1; i += step) parts.push(line.slice(i, i + step + 1));
  return parts;
}
