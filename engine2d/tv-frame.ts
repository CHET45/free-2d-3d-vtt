// How a flat map stands on a screen for a television (engine/net/tv/screen.ts) so that everybody it follows is in the
// picture. Pure.

import { clampView, fitView, toScreen, type Size, type View } from './view.ts';

/** The least of the map that is shown from top to bottom, metres: one figurine does not fill the screen. */
const LEAST_M = 15;
/** The figurines stand inside this share of the screen when the view is chosen, and may walk to the second one before it moves. */
const CHOSEN = 0.62;
const KEPT = 0.84;
/** Of the height of the screen: the words at the top and at the bottom may stand over nothing there when the map ends. */
const WORDS = 0.12;
/** A view this many times farther out than it needs to be comes nearer. */
const TOO_FAR = 1.7;

type Point = readonly [number, number];
const middle = (list: readonly number[]): number => (Math.min(...list) + Math.max(...list)) / 2;
const span = (list: readonly number[]): number => Math.max(...list) - Math.min(...list);

/** The whole map: the screen has no panels to leave room for. */
export const wholeMap = (screen: Size, map: Size): View => fitView(map, screen);

/** The middle of the screen along one side, so that no emptiness past the map's edge shows while the map is the larger. */
const inside = (at: number, map: number, seen: number, over = 0): number =>
  (map <= seen ? map / 2 : Math.min(map - seen / 2 + over, Math.max(seen / 2 - over, at)));

/** The view with all the points in it, never farther out than the whole map. */
export function frameFlat(points: readonly Point[], screen: Size, map: Size): View {
  const xs = points.map((p) => p[0]);
  const zs = points.map((p) => p[1]);
  const scale = Math.min(
    screen.h / LEAST_M,
    (screen.w * CHOSEN) / Math.max(span(xs), 0.01),
    (screen.h * CHOSEN) / Math.max(span(zs), 0.01),
  );
  const all = wholeMap(screen, map);
  if (scale <= all.scale) return all;
  const [w, h] = [screen.w / scale, screen.h / scale];
  return clampView({ x: inside(middle(xs), map.w, w), z: inside(middle(zs), map.h, h, h * WORDS), scale }, screen, map);
}

/** Whether the view may stay as it is: everybody well inside it, and not much farther out than it needs to be. */
export function keepsFlat(view: View, points: readonly Point[], screen: Size, map: Size): boolean {
  const want = frameFlat(points, screen, map);
  if (want.scale / view.scale > TOO_FAR) return false;
  // by an edge of the map they may stand far from the middle
  if (Math.hypot(want.x - view.x, want.z - view.z) < 0.05 && Math.abs(want.scale / view.scale - 1) < 0.02) return true;
  return points.every(([x, z]) => {
    const [px, py] = toScreen(view, screen, x, z);
    return Math.abs(px / screen.w - 0.5) <= KEPT / 2 && Math.abs(py / screen.h - 0.5) <= KEPT / 2;
  });
}
