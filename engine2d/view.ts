// The 2D camera, pure: which point of the map (metres) is in the middle of the screen and how many pixels a metre takes.
// Pan, zoom at a point, the whole map (Home), and the limits that keep the map on the screen.

export interface View {
  /** The map point at the middle of the screen, metres. */
  x: number;
  z: number;
  /** CSS pixels per metre. */
  scale: number;
}

export interface Size {
  w: number;
  h: number;
}

/** Pixels of the screen panels cover at each side, which «Вся карта» leaves free. */
export interface Inset {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/** Room left around the whole map by «Вся карта», CSS pixels. */
export const FIT_PAD = 24;
/** The closest look: pixels per metre (a 1.5 m cell is 600 px). */
export const MAX_SCALE = 400;
/** How far out from the whole map one may zoom. */
export const MIN_OF_FIT = 0.5;
/** At least this much of the map stays on the screen while panning, CSS pixels. */
export const KEEP_PX = 80;

export function toScreen(v: View, s: Size, x: number, z: number): [number, number] {
  return [(x - v.x) * v.scale + s.w / 2, (z - v.z) * v.scale + s.h / 2];
}

export function toMap(v: View, s: Size, px: number, py: number): [number, number] {
  return [(px - s.w / 2) / v.scale + v.x, (py - s.h / 2) / v.scale + v.z];
}

/** With less room than this beside the docked panel (a phone, where the sheet takes the screen) «Вся карта» goes under it, CSS pixels. */
export const MIN_BESIDE = 240;
/** Beside the panel one spot still shows with this much room, CSS pixels. */
const MIN_SPOT = 100;

/** What «Вся карта» leaves free of the screen now. */
export interface FitRoom {
  /** The free part the whole map was last fitted to. */
  fit(): Inset;
  /** What the limits of the zoom go by: beside a panel that is open one may zoom out until the whole map stands beside it. */
  limits(): Inset;
  /** Where one spot is shown in the middle: beside the panel that is open, though the whole map may have no room there. */
  spot(): Inset;
  /** «Вся карта» is pressed: from here on the map keeps clear of the panel as it is now. */
  ask(): void;
  /** The screen changed its size: a panel that has closed or narrowed since is no longer kept clear of. */
  resized(): void;
  /** A bar over the bottom panel (the replay's) covers this much of the screen from its lower edge. */
  over(px: number): void;
}

/**
 * The docked panel (the sheet, the GM's console) lies over the map: it opens, widens and closes, and the map neither moves
 * nor changes its size. Only a press of «Вся карта» takes the panel into account. `width`: the screen's.
 */
export function createFitRoom(o: { top: number; bottom: number; dock(): number; width(): number }): FitRoom {
  let aside = 0;
  let covered = 0;
  const bottom = (): number => Math.max(o.bottom, covered);
  const beside = (least = MIN_BESIDE): number => {
    const px = o.dock();
    return o.width() - px >= least ? px : 0;
  };
  return {
    fit: () => ({ top: o.top, bottom: bottom(), right: aside }),
    limits: () => ({ top: o.top, bottom: bottom(), right: Math.max(aside, beside()) }),
    spot: () => ({ top: o.top, bottom: bottom(), right: beside(MIN_SPOT) }),
    ask() {
      aside = beside();
    },
    resized() {
      aside = Math.min(aside, beside());
    },
    over(px) {
      covered = px;
    },
  };
}

/**
 * While the GM sets the map up the docked panel does move it: the whole map is fitted beside the panel at the start and
 * each time the panel opens, widens or closes, as long as no hand moved the view (`whole`). The end leaves it where it is.
 */
export function createBeside(o: { dock(): number; whole(): boolean; fit(): void }): { set(on: boolean): void; changed(): void } {
  let on = false;
  let was = 0;
  return {
    set(now) {
      if (on === now) return;
      on = now;
      was = o.dock();
      if (on) o.fit();
    },
    changed() {
      const px = o.dock();
      if (!on || px === was) return;
      was = px;
      if (o.whole()) o.fit();
    },
  };
}

/** The scale that shows the whole map with FIT_PAD around it, in the part of the screen the panels leave free. */
export function fitScale(map: Size, s: Size, inset: Inset = {}): number {
  const { left = 0, right = 0, top = 0, bottom = 0 } = inset;
  const w = Math.max(1, s.w - left - right - 2 * FIT_PAD);
  const h = Math.max(1, s.h - top - bottom - 2 * FIT_PAD);
  return Math.min(w / map.w, h / map.h);
}

/** The whole map in the middle of the part of the screen the panels leave free. */
export function fitView(map: Size, s: Size, inset: Inset = {}): View {
  const { left = 0, right = 0, top = 0, bottom = 0 } = inset;
  const scale = fitScale(map, s, inset);
  return { x: map.w / 2 - (left - right) / 2 / scale, z: map.h / 2 - (top - bottom) / 2 / scale, scale };
}

/**
 * The view kept inside its limits: the scale between half the whole map and MAX_SCALE, the map not panned away. Beside
 * wide panels (the GM's console) the whole map may be smaller than that half, and is still allowed.
 */
export function clampView(v: View, s: Size, map: Size, inset: Inset = {}): View {
  const min = Math.min(fitScale(map, s) * MIN_OF_FIT, fitScale(map, s, inset), MAX_SCALE);
  const scale = Math.min(MAX_SCALE, Math.max(min, v.scale));
  const rx = Math.max(0, s.w / 2 - KEEP_PX) / scale;
  const rz = Math.max(0, s.h / 2 - KEEP_PX) / scale;
  return {
    x: Math.min(map.w + rx, Math.max(-rx, v.x)),
    z: Math.min(map.h + rz, Math.max(-rz, v.z)),
    scale,
  };
}

/**
 * The view after the screen changed its size (a resize, a turned phone; a panel over the map is no such change): fitted again
 * while it is still «the whole map» — nothing moved it since the last fit — and no glide runs, else the same view held
 * within the limits. A view a hand, a look at a place or the GM's «Смотрите сюда» set is no longer whole.
 */
export function viewOnScreenChange(v: View, whole: boolean, gliding: boolean, map: Size, s: Size, inset: Inset = {}): View {
  return whole && !gliding ? fitView(map, s, inset) : clampView(v, s, map, inset);
}

/** Whether a label with its middle at (x, y) lies on a box of the screen. */
export const overBox = (b: { x: number; y: number; w: number; h: number }, x: number, y: number, halfW: number, halfH: number): boolean =>
  x + halfW > b.x && x - halfW < b.x + b.w && y + halfH > b.y && y - halfH < b.y + b.h;

/** Moved by a drag of (dx, dy) screen pixels: the map follows the pointer. */
export function panBy(v: View, dx: number, dy: number): View {
  return { x: v.x - dx / v.scale, z: v.z - dy / v.scale, scale: v.scale };
}

/** Zoomed by `factor` keeping the map point under (px, py) where it is; limits applied. */
export function zoomAt(v: View, s: Size, map: Size, px: number, py: number, factor: number, inset: Inset = {}): View {
  const [mx, mz] = toMap(v, s, px, py);
  const want = clampView({ ...v, scale: v.scale * factor }, s, map, inset).scale;
  const next = { scale: want, x: mx - (px - s.w / 2) / want, z: mz - (py - s.h / 2) / want };
  return clampView(next, s, map, inset);
}

/** A view on a point at a given scale (a place, a figurine), limits applied; `inset`: in the middle of what the panels leave free. */
export function lookAt(s: Size, map: Size, x: number, z: number, scale: number, inset: Inset = {}): View {
  const { left = 0, right = 0, top = 0, bottom = 0 } = inset;
  return clampView({ x: x - (left - right) / 2 / scale, z: z - (top - bottom) / 2 / scale, scale }, s, map, inset);
}

/** Between two views, `t` from 0 to 1: the scale on a log curve, so a zoom feels even. */
export function blend(a: View, b: View, t: number): View {
  const k = Math.min(1, Math.max(0, t));
  const scale = Math.exp(Math.log(a.scale) + (Math.log(b.scale) - Math.log(a.scale)) * k);
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, scale };
}

/** The wheel: one notch of a mouse (deltaY 100) zooms by about 1.2; a touchpad's small deltas zoom smoothly. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-300, Math.min(300, px)) * 0.0018);
}

/** The largest step of a touchpad's pinch, pixels; a notch of a mouse is 50 and more on every screen. */
const PINCH_STEP = 40;

/**
 * The wheel with Ctrl held: so a browser tells of a touchpad's pinch too, whose small steps zoom more each. A mouse zooms
 * as without Ctrl.
 */
export const ctrlWheelFactor = (deltaY: number, deltaMode = 0): number =>
  (deltaMode === 0 && Math.abs(deltaY) < PINCH_STEP ? Math.exp(-deltaY * 0.01) : wheelFactor(deltaY, deltaMode));

/**
 * The GM's «Смотрите сюда» of a 2D map as the table's camera message (`look`): a camera straight over the view's
 * middle, as high over the map as the screen shows metres from top to bottom. A player's page of another size shows
 * the same height of the map round the same point. `y`: the floor looked at.
 */
export function viewToLook(v: View, s: Size, y = 0): { position: [number, number, number]; target: [number, number, number] } {
  const height = s.h / v.scale;
  return { position: [v.x, y + height, v.z], target: [v.x, y, v.z] };
}

/** The view of a camera message on this screen: its target in the middle, its height (or distance) top to bottom. */
export function lookToView(look: { position: readonly number[]; target: readonly number[] }, s: Size): View {
  const [px, py, pz] = look.position;
  const [tx, ty, tz] = look.target;
  const metres = Math.max(1, Math.hypot(px - tx, py - ty, pz - tz));
  return { x: tx, z: tz, scale: s.h / metres };
}
