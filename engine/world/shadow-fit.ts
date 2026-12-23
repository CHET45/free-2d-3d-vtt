// engine/world/shadow-fit.ts
// Where the moving shadow map lies (pure): a square in the sun's space (x right, y up as the sun looks down its rays)
// around what the camera sees of the scene. Its side is one of SIDE_STEPS steps per doubling and its corner sits on its
// own texel grid, so a shadow keeps its texels while the view moves and never crawls; the square is kept while the view stays
// inside it and is no more than twice as large as the view needs, so most camera frames render no shadow map at all.

/** A rectangle in the sun's space, metres. */
export interface Rect { minX: number; minY: number; maxX: number; maxY: number }

/** The square of the moving map: its lower corner and side, metres. */
export interface Fit { minX: number; minY: number; size: number }

/** Sides per doubling: a side is 2^(k / SIDE_STEPS) metres, never more than a fifth too large. */
export const SIDE_STEPS = 4;
/** The smallest side of the square, metres. */
export const FIT_MIN_M = 8;
/** Room around the view's rectangle when a square is made: a little pan or turn stays inside. */
export const FIT_MARGIN = 1.25;

/** The box of the view's points in the sun's space, cut to the scene's; null when they miss it. */
export function needRect(points: ReadonlyArray<readonly [number, number]>, scene: Rect): Rect | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  minX = Math.max(minX, scene.minX);
  minY = Math.max(minY, scene.minY);
  maxX = Math.min(maxX, scene.maxX);
  maxY = Math.min(maxY, scene.maxY);
  return minX <= maxX && minY <= maxY ? { minX, minY, maxX, maxY } : null;
}

/** Whether the square holds the rectangle. */
export function holds(f: Fit, r: Rect): boolean {
  return r.minX >= f.minX && r.minY >= f.minY && r.maxX <= f.minX + f.size && r.maxY <= f.minY + f.size;
}

/**
 * The square for `need`: `current` while it holds `need` and a square of half its side could not, else a new one,
 * the smallest side of the steps that holds `need` with FIT_MARGIN (FIT_MIN_M at least), centred on it and snapped to
 * its texels of `mapSize`.
 */
export function fitFor(need: Rect, current: Fit | null, mapSize: number): Fit {
  const span = Math.max(need.maxX - need.minX, need.maxY - need.minY) * FIT_MARGIN;
  const size = Math.max(FIT_MIN_M, 2 ** (Math.ceil(Math.log2(Math.max(span, 1e-6)) * SIDE_STEPS - 1e-9) / SIDE_STEPS));
  if (current && holds(current, need) && size * 2 > current.size) return current;
  const texel = size / mapSize;
  const snap = (v: number) => Math.floor(v / texel) * texel;
  const minX = snap((need.minX + need.maxX) / 2 - size / 2);
  const minY = snap((need.minY + need.maxY) / 2 - size / 2);
  return { minX, minY, size };
}
