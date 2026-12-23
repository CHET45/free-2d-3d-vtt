// The GM's drawing before it goes to the server, pure: the corners of a polygon as they are clicked, and a brush
// stroke thinned to what one action may hold (LIMITS.maskActionPoints).

import { LIMITS } from '../../shared/limits.ts';
import type { Vec2 } from '../../shared/model.ts';

/** A click this close to the first corner (or the last one, a double click) closes the polygon, CSS pixels. */
export const CLOSE_PX = 10;

/** Brush radius: the wheel's steps and the limits, metres. */
export const BRUSH_MIN = Math.max(LIMITS.maskRadius[0], 0.25);
export const BRUSH_MAX = Math.min(LIMITS.maskRadius[1], 15);

/**
 * One click of the polygon tool: a new corner, or, with three corners or more, the polygon closed by a click near its
 * first corner or its last one (the second click of a double click). `near(a)`: whether the click is within CLOSE_PX of
 * that corner on the screen.
 */
export function polygonClick(points: readonly Vec2[], p: Vec2, near: (a: Vec2) => boolean): { points: Vec2[]; done: boolean } {
  const n = points.length;
  if (n >= 3 && (near(points[0]) || near(points[n - 1]))) return { points: [...points], done: true };
  // a double click with fewer corners: the second click is no new corner
  if (n > 0 && near(points[n - 1])) return { points: [...points], done: false };
  if (n >= LIMITS.maskActionPoints) return { points: [...points], done: false };
  return { points: [...points, p], done: false };
}

/** A brush point while the stroke is drawn: kept when it is far enough from the last kept one (a share of the radius). */
export function strokeStep(points: Vec2[], p: Vec2, r: number): boolean {
  const last = points[points.length - 1];
  if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < Math.max(0.02, r * 0.2)) return false;
  points.push(p);
  return true;
}

/** To the stretch from `a` to `b`, not the line past its ends: a stroke that turns back keeps its far point. */
function apart(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}

/** Ramer–Douglas–Peucker: the points that keep the line within `eps` of the original. */
function simplify(points: readonly Vec2[], eps: number): Vec2[] {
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
export function thinStroke(points: readonly Vec2[], r: number, max: number = LIMITS.maskActionPoints): Vec2[][] {
  const cap = Math.max(0.005, r * THIN_MAX);
  let eps = Math.min(cap, Math.max(0.005, r * 0.1));
  let out = simplify(points, eps);
  while (out.length > max && eps < cap) {
    eps = Math.min(cap, eps * 2);
    out = simplify(out, eps);
  }
  const line = out.map((p): Vec2 => [round(p[0]), round(p[1])]);
  if (line.length <= max) return [line];
  const parts: Vec2[][] = [];
  const step = Math.max(1, max - 1);
  for (let i = 0; i < line.length - 1; i += step) parts.push(line.slice(i, i + step + 1));
  return parts;
}

/** The next brush radius after a wheel step (up: larger), within the limits, on a 0.25 m ladder. */
export function brushStep(r: number, up: boolean): number {
  const k = up ? 1.2 : 1 / 1.2;
  const next = Math.round(r * k * 4) / 4;
  const moved = next === r ? r + (up ? 0.25 : -0.25) : next;
  return Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, moved));
}
