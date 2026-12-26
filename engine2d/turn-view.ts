// The view of a flat map after whose turn it is, pure. On another's turn he and the player's own figurine are both in the
// picture; where they do not fit the view goes farther out, to half of the scale the player chose and no more, and where
// even that is not enough it goes to the one whose turn it is alone, at the scale the player chose. Every turn is counted
// from that scale, so one who stands nearer brings the view nearer again. The player's own turn gives it back.

import { BRING_ROOM_PX, edgeShift } from '../engine/stage-keys.ts';
import { clampView, panBy, toMap, toScreen, type Size, type View } from './view.ts';

/** How many times farther out than the player's own scale the view may go. */
export const FARTHER = 2;
/** Of a side of the open stage no more than this share is kept clear at each end: a phone held sideways is low. */
const CLEAR = 1 / 4;

type Point = readonly [number, number];
export interface Box { x: number; y: number; w: number; h: number }
/** The scale the player had before the view went farther out for him, and the one it went to. */
export interface Eased { base: number; to: number }

export interface TurnAsk {
  view: View;
  screen: Size;
  map: Size;
  /** What the panels leave open of the screen, under the bar of the round; CSS pixels. */
  box: Box;
  /** The room a disc takes from its middle, metres. */
  disc: number;
  /** Whose turn it is. */
  who: Point;
  /** The player's own figurine, to be seen beside him; null: there is none to look after. */
  own: Point | null;
  /** It is the player's own turn. */
  back: boolean;
  /** What the last call answered; it counts only while the scale is still the one it set (`held`). */
  eased: Eased | null;
}

const same = (a: number, b: number): boolean => Math.abs(a / b - 1) < 1e-3;

/**
 * What the page took from the player's scale, while the view still has it: null after a zoom of his own. A turned phone
 * may hold the view at a larger scale than was set, the least it allows.
 */
const held = (eased: Eased | null, view: View, screen: Size, map: Size): Eased | null => {
  if (eased === null || same(view.scale, eased.to)) return eased;
  const least = clampView({ ...view, scale: eased.to }, screen, map).scale;
  return view.scale > eased.to && view.scale <= least * (1 + 1e-3) ? { base: eased.base, to: view.scale } : null;
};

/** The view at another scale with the map point `p` where it stands on the screen. */
const scaled = (v: View, p: Point, scale: number): View => ({ scale, x: p[0] - ((p[0] - v.x) * v.scale) / scale, z: p[1] - ((p[1] - v.z) * v.scale) / scale });

/** The largest scale at which both stand clear of the edges, by one side: the names need pixels, the discs metres. */
const fitting = (metres: number, px: number, disc: number): number =>
  Math.min((px - 2 * Math.min(BRING_ROOM_PX, px * CLEAR)) / Math.max(metres, 1e-6), px / (metres + 2 * disc));

/** How far a span of the screen has to go to stand between `from` and `to`, given that it fits. */
const within = (a: number, b: number, from: number, to: number): number => {
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  return lo < from ? lo - from : hi > to ? hi - to : 0;
};

/** The view for this turn, the same object when it may stay, and what to remember for the next one. */
export function turnView(o: TurnAsk): { view: View; eased: Eased | null } {
  const { view, screen, box, who } = o;
  const kept = held(o.eased, view, screen, o.map);
  const alone = (v: View): View => {
    // close to, the disc itself is wider than the room for a name
    const [dx, dy] = edgeShift(...toScreen(v, screen, ...who), box, Math.max(BRING_ROOM_PX, o.disc * v.scale));
    return dx === 0 && dy === 0 ? v : panBy(v, -dx, -dy);
  };
  if (o.back) return { view: alone(kept === null ? view : scaled(view, who, kept.base)), eased: null };
  if (o.own !== null) {
    const base = kept?.base ?? view.scale;
    const scale = Math.min(base, fitting(Math.abs(who[0] - o.own[0]), box.w, o.disc), fitting(Math.abs(who[1] - o.own[1]), box.h, o.disc));
    // the map's own limit may be nearer than that
    if (scale >= (base / FARTHER) * (1 - 1e-6) && same(clampView({ ...view, scale }, screen, o.map).scale, scale)) {
      const v = same(scale, view.scale) ? view : scaled(view, who, scale);
      const [[ax, ay], [bx, by]] = [toScreen(v, screen, ...who), toScreen(v, screen, ...o.own)];
      const clear = (px: number): number => Math.max(Math.min(BRING_ROOM_PX, px * CLEAR), o.disc * scale) - 1e-6;
      const [mx, my] = [clear(box.w), clear(box.h)];
      const dx = within(ax, bx, box.x + mx, box.x + box.w - mx);
      const dy = within(ay, by, box.y + my, box.y + box.h - my);
      return { view: dx === 0 && dy === 0 ? v : panBy(v, -dx, -dy), eased: same(scale, base) ? null : { base, to: v.scale } };
    }
  }
  return { view: alone(kept === null ? view : scaled(view, who, kept.base)), eased: null };
}

/**
 * The fight is over: the scale the player had, about his own figurine while it is on the open stage, else about the middle
 * of that; the same object when the page did not take the scale from him.
 */
export function restView({ view, screen, box, disc, own, eased: last }: Pick<TurnAsk, 'view' | 'screen' | 'box' | 'disc' | 'own' | 'eased'>, map: Size): View {
  const eased = held(last, view, screen, map);
  if (eased === null) return view;
  const [x, y] = own === null ? [-1, -1] : toScreen(view, screen, ...own);
  if (own !== null && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return turnView({ view, screen, map, box, disc, who: own, own: null, back: true, eased }).view;
  return scaled(view, toMap(view, screen, box.x + box.w / 2, box.y + box.h / 2), eased.base);
}
