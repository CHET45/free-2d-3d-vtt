// The view moved without drawing the map anew, pure. The canvases are wider than the screen by a border; what was drawn
// with the border is shifted while the view moves at the same scale, and drawn again when the border runs out. The layers
// stand in groups, each drawn for a view of its own, so that they run out one after another and no frame has them all to do.

import type { Size, View } from './view.ts';

/** The border past each edge of the screen, CSS pixels: a sixth of its shorter side, within these. A wider one costs every other frame. */
const BORDER = [64, 96] as const;
export const borderOf = (s: Size): number => Math.min(BORDER[1], Math.max(BORDER[0], Math.round(Math.min(s.w, s.h) / 6)));

/** What a group shows: the view it was drawn for (null: nothing yet), and how much of the border was drawn with it. */
export interface Kept { view: View | null; pad: number }

/** The view with the corner of the map on a whole device pixel: shifted by any way at one scale a picture stays sharp. */
export function snapView(v: View, s: Size, dpr: number): View {
  const at = (mid: number, half: number): number => (half - Math.round((half - mid * v.scale) * dpr) / dpr) / v.scale;
  return { x: at(v.x, s.w / 2), z: at(v.z, s.h / 2), scale: v.scale };
}

/** How far what was drawn for `was` lies off now, CSS pixels on whole device ones; null when it is of another scale. */
export function shiftOf(was: View, now: View, dpr: number): [number, number] | null {
  if (was.scale !== now.scale) return null;
  const px = (d: number): number => Math.round(d * now.scale * dpr) / dpr || 0;
  return [px(was.x - now.x), px(was.z - now.z)];
}

/**
 * The shake of an effect, CSS pixels, no farther than the darkness reaches past the screen: it was drawn with `pad` of the
 * border and is shifted by `shift` already. Beyond that the map would stand bare at the edge.
 */
export function shakeWithin(shake: readonly [number, number], shift: readonly [number, number], pad: number): [number, number] {
  const held = (d: number, by: number): number => {
    const left = Math.max(0, pad - Math.abs(by));
    return Math.max(-left, Math.min(left, d)) || 0;
  };
  return [held(shake[0], shift[0]), held(shake[1], shift[1])];
}

/** Pictures ahead a group is drawn before its border ends. */
const AHEAD = 3;

/**
 * Which groups to draw for this view, with how much of the border; null: the group is shifted. `step`: how far the view
 * went since the last picture, CSS pixels. A border that would be used up at once is not worth its drawing.
 */
export function planShift(groups: readonly Kept[], now: View, step: number, border: number, dpr: number): Array<number | null> {
  const pad = step * AHEAD > border ? 0 : border;
  const left = groups.map(({ view, pad: has }) => {
    const by = view && shiftOf(view, now, dpr);
    return by ? has - Math.max(Math.abs(by[0]), Math.abs(by[1])) : null;
  });
  // another scale: nothing of it can be shifted, and the next picture will be of another one still
  const out: Array<number | null> = left.map((l) => (l === null ? 0 : l < 0 ? pad : null));
  if (step > 0 && !out.some((o) => o !== null)) {
    // one of them ahead of its time
    const least = left.reduce<number>((m, l, i) => (l! < left[m]! ? i : m), 0);
    if (left[least]! < step * AHEAD) out[least] = pad;
  }
  return out;
}
