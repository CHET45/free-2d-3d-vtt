// The GM's drawing before it goes to the server, pure: the corners of a polygon as they are clicked and the brush's
// size. The brush's stroke itself is thinned by shared/stroke.ts.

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

/** The next brush radius after a wheel step (up: larger), within the limits, on a 0.25 m ladder. */
export function brushStep(r: number, up: boolean): number {
  const k = up ? 1.2 : 1 / 1.2;
  const next = Math.round(r * k * 4) / 4;
  const moved = next === r ? r + (up ? 0.25 : -0.25) : next;
  return Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, moved));
}
