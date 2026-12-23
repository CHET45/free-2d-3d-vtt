// Pure rules of looking at what is under the pointer: a turn about it, a zoom towards it, a pan that holds it, a flight to
// it. `camera.ts` applies them; they take plain numbers so a test can run them without a page.

/** How close (m) a zoom comes to the surface under the pointer. */
export const NEAR_SURFACE = 0.4;
/** A flight to a detail ends this far (m) from it, or halfway when the camera is nearer. */
export const DETAIL_DISTANCE = 2;
/** Zoom steps further apart than this (ms) start a new burst, which looks under the pointer again. */
export const ZOOM_BURST_MS = 250;
/** Inside a burst the pointer may wander this far (px) and keep the point it zooms to. */
export const ZOOM_HOLD_PX = 12;
/** Inside a long burst with the pointer moving, a new look comes no sooner than this (ms): a ray into a large scene costs milliseconds. */
export const ZOOM_RELOOK_MS = 300;
/** With nothing under the pointer, the zoom heads for a point at least this far (m) ahead along it. */
export const EMPTY_DEPTH = 4;
/** Two clicks this close in time (ms) and place (px) are a double click. */
export const DOUBLE_MS = 400;
export const DOUBLE_PX = 12;

/**
 * The distance to the zoom point after a step of factor `k`: no stop on the way in until `near`, at most `far` on the
 * way out. A camera already nearer than `near` (or farther than `far`) is never pushed back (or pulled in) by a step.
 */
export function zoomDistance(dist: number, k: number, near: number, far: number): number {
  return Math.min(Math.max(far, dist), Math.max(Math.min(near, dist), dist * k));
}

/** Where a zoom point was found: the pointer then, when it was last used and when it was last looked for (ms). */
export interface ZoomMark {
  x: number;
  y: number;
  t: number;
  looked: number;
}

/**
 * What a zoom step does about its point. 'keep': the pointer stayed, the point holds. 'slide': the pointer moved inside
 * a burst, the point slides along the new pointer ray at the same distance (no ray into the scene). 'look': a new burst,
 * or a long one whose last look is old enough: one ray into the scene.
 */
export function zoomAim(last: ZoomMark | null, x: number, y: number, now: number): 'keep' | 'slide' | 'look' {
  if (!last || now - last.t > ZOOM_BURST_MS) return 'look';
  if (Math.hypot(x - last.x, y - last.y) <= ZOOM_HOLD_PX) return 'keep';
  return now - last.looked >= ZOOM_RELOOK_MS ? 'look' : 'slide';
}

/** How far from a detail a flight to it ends, seen from `dist` away. */
export function detailDistance(dist: number): number {
  return Math.min(DETAIL_DISTANCE, Math.max(Math.min(NEAR_SURFACE, dist), dist / 2));
}

/** A click (client px, ms) is the second of a double click after `prev`. */
export function isDouble(prev: { x: number; y: number; t: number } | null, p: { x: number; y: number; t: number }): boolean {
  return prev !== null && p.t - prev.t <= DOUBLE_MS && Math.hypot(p.x - prev.x, p.y - prev.y) <= DOUBLE_PX;
}

type V3 = readonly [number, number, number];

/**
 * Where the line `o + t·d` runs inside the box [min, max]: its entry and exit along it, the entry behind `o` (t < 0)
 * when `o` is inside; null when the line misses the box or the box lies wholly behind.
 */
export function lineInBox(o: V3, d: V3, min: V3, max: V3): [number, number] | null {
  let t0 = -Infinity;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < min[i] || o[i] > max[i]) return null;
      continue;
    }
    const a = (min[i] - o[i]) / d[i];
    const b = (max[i] - o[i]) / d[i];
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1 && t1 >= 0 ? [t0, t1] : null;
}
