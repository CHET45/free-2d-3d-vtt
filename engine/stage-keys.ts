// engine/stage-keys.ts
// The stage without a mouse: arrows move the view (or the figurine in hand, which the figurine layers bind before
// these), «+» and «−» bring it nearer and farther. Keys of a field never come here (engine/input.ts); a key pressed in a
// window or a side panel stays there: its lists and scrolls have the arrows.

import type { Input, KeyPress } from './input-core.ts';
import { pageBox, uiScale } from './shell/ui-scale.ts';

/** The screen direction of each arrow: x to the right, y down. */
export const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
// by the place of the key and, where a layout keeps the sign on another one, by the sign itself
const NEARER = ['Equal', 'NumpadAdd', 'key:+'];
const FARTHER = ['Minus', 'NumpadSubtract', 'key:-'];

/** One press of an arrow moves the view this far, CSS pixels; held down, the key repeats. */
export const PAN_STEP_PX = 90;
/** One press of «+» brings the view this much nearer; «−» the inverse. */
export const ZOOM_STEP = 1.25;

/** What has its own use for the arrows: a popover, a window, the side panel, a floating panel, a menu. */
const WINDOWS = '[role="dialog"], [aria-modal="true"], .sh-dock, .sh-float, [role="menu"], [role="listbox"]';
/** What Enter or Space would press. */
const CONTROLS = 'button, a[href], summary, select, [role="button"], [role="menuitem"]';

/** What has the focus, when it is an element (a page without a document: nothing). */
const focused = (): Element | null => {
  const at = typeof document === 'undefined' ? null : document.activeElement;
  return at !== null && typeof at.closest === 'function' ? at : null;
};

/** The focus is on the stage: on the page itself, the canvas or a button of the bars, not in a window. */
export function onStage(): boolean {
  return focused()?.closest(WINDOWS) == null;
}

/** As `onStage`, and the focus is on nothing that Enter itself presses. */
export function enterOnStage(): boolean {
  return onStage() && focused()?.closest(CONTROLS) == null;
}

/** Whether Enter casts what is aimed: not while the focus is on a control of its own, but for the cell the aim began at. */
export function enterCasts(): boolean {
  const on = focused()?.closest(CONTROLS);
  return on == null || on.matches('.sl.aimed');
}

/** A key began an aim: a button of the stage left in focus by a click gives the focus, and so the Enter, to the map or the scene. Not one in a window. */
export function toStage(): void {
  if (!onStage() || enterOnStage()) return;
  const canvas = document.querySelector<HTMLElement>('canvas[tabindex="0"]');
  canvas?.focus({ preventScroll: true });
  // a hotkey, not the way of Tab: the aim itself is what is looked at
  canvas?.classList.remove('by-key');
}

/**
 * Tab reaches the stage, with a frame (`.by-key`) while the keys lead there and none for a mouse. `:focus-visible` alone
 * would not do: after one hotkey it holds for a canvas the mouse uses, to the end of the game.
 */
export function reachByTab(canvas: HTMLElement): void {
  canvas.tabIndex = 0;
  const frame = (on: boolean) => (): void => {
    canvas.classList.toggle('by-key', on);
  };
  canvas.addEventListener('focus', () => frame(canvas.matches(':focus-visible'))());
  canvas.addEventListener('blur', frame(false));
  canvas.addEventListener('pointerdown', frame(false));
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') frame(true)();
  });
}

export interface StageView {
  /** The view moves so that what lies `dx`, `dy` CSS pixels off the middle comes to it. */
  pan(dx: number, dy: number): void;
  /** `k` > 1 nearer, < 1 farther, about the middle of the screen. */
  zoom(k: number): void;
  /** The GM holds the camera: no key moves it. */
  locked(): boolean;
}

/** Arrows pan the view and «+», «−» zoom it, after every other binding of these keys (a figurine in hand goes first). */
export function bindStageKeys(input: Pick<Input, 'bindKey'>, view: StageView): () => void {
  const offs: Array<() => void> = [];
  for (const [code, [x, y]] of Object.entries(ARROWS)) {
    offs.push(input.bindKey(code, (k: KeyPress) => {
      if (k.handled || !onStage() || view.locked()) return false;
      view.pan(x * PAN_STEP_PX, y * PAN_STEP_PX);
      return true;
    }, -10));
  }
  const zoom = (k: number) => (press: KeyPress): boolean => {
    // a Nordic «+» sits where others have «−»: what the key types goes before its place
    if ((press.key === '+' && k < 1) || (press.key === '-' && k > 1)) return false;
    if (press.handled || !onStage() || view.locked()) return false;
    view.zoom(k);
    return true;
  };
  for (const code of NEARER) offs.push(input.bindKey(code, zoom(ZOOM_STEP), -10));
  for (const code of FARTHER) offs.push(input.bindKey(code, zoom(1 / ZOOM_STEP), -10));
  return () => offs.splice(0).forEach((off) => off());
}

/**
 * Tab through `ids` from `now`: the next one (`back`: the one before), the first when none of them is chosen; null past
 * the end, where the focus leaves the stage.
 */
export function cycle<T>(ids: readonly T[], now: T | null, back = false): T | null {
  if (!ids.length) return null;
  const i = now === null ? -1 : ids.indexOf(now);
  if (i < 0) return back ? ids[ids.length - 1] : ids[0];
  return ids[i + (back ? -1 : 1)] ?? null;
}

/** Room kept between a point the keys lead and the edge of the screen, CSS pixels. */
export const EDGE_ROOM_PX = 80;

/**
 * How far the view has to move (CSS pixels, as `StageView.pan` takes it) so that a point at (`x`, `y`) stands at least
 * `room` inside `box` (shrunk to its middle when it is smaller than twice that). [0, 0] when it does.
 */
export function edgeShift(x: number, y: number, box: { x: number; y: number; w: number; h: number }, room = EDGE_ROOM_PX): [number, number] {
  const along = (p: number, start: number, size: number): number => {
    const m = Math.min(room, size / 2);
    if (p < start + m) return p - (start + m);
    if (p > start + size - m) return p - (start + size - m);
    return 0;
  };
  return [along(x, box.x, box.w), along(y, box.y, box.h)];
}

/** The top row of the screen (the scene button, the round bar) and the bottom panel at its usual height, CSS pixels. */
export const TOP_ROW_PX = 56;
export const BOTTOM_PANEL_PX = 92;

/**
 * What the panels leave open of a stage at `at`, pixels of the page: under the top row, over the bottom panel, left of a docked
 * panel `dock` wide (the panels' own pixels, as the shell counts them).
 */
export function openStage(at: { x: number; y: number; w: number; h: number }, dock: number): { x: number; y: number; w: number; h: number } {
  const k = uiScale();
  return { x: at.x, y: at.y + TOP_ROW_PX * k, w: Math.max(1, at.w - dock * k), h: Math.max(1, at.h - (TOP_ROW_PX + BOTTOM_PANEL_PX) * k) };
}

/** The figurine whose turn it is keeps this far from the edges with its name, CSS pixels. */
export const BRING_ROOM_PX = 56;

/**
 * The view after whose turn it is: how far it goes (as `StageView.pan` takes it) for a point at (`x`, `y`) of the screen to be
 * seen in `open`, under a bar of the round that reaches down to `bar`, `room` from its edges. [0, 0] when it is seen already.
 */
export function bringShift(x: number, y: number, open: { x: number; y: number; w: number; h: number }, bar: number, room = BRING_ROOM_PX): [number, number] {
  return edgeShift(x, y, underBar(open, bar), room);
}

/** What is left of `open` under a bar of the round that reaches down to `bar`; one over half of the stage and more counts for half. */
export function underBar(open: { x: number; y: number; w: number; h: number }, bar: number): { x: number; y: number; w: number; h: number } {
  const top = Math.min(Math.max(open.y, bar), open.y + open.h / 2);
  return { ...open, y: top, h: open.y + open.h - top };
}

/** Where the bar of the round and the order of turns under it end, CSS pixels of the page. */
export function barBottom(strip: Element): number {
  const box = pageBox(strip);
  return box.width > 0 && box.height > 0 ? box.bottom : 0;
}

/** A finger carrying a figurine this near an edge of the open stage slides the view, CSS pixels. */
export const SLIDE_EDGE_PX = 44;
/** This much further into an edge says that a finger wants past it, CSS pixels: more than it trembles. */
const PUSH_PX = 10;
/** Where less than that is left before the screen ends, half of what is left does, but no less than a tremble. */
const TREMBLE_PX = 4;
/** A finger that rests in the band for so long wants past the edge too, seconds. */
const REST_S = 0.6;

/**
 * The edge under one drag of a finger. Give it the `edgeShift` of the press and of every move: it answers how far the view is
 * to slide. A figurine that stands near an edge can be moved there without the view running: an edge counts once the finger
 * was away from it, goes on into it, or rests there. For the rest give every frame too: where the finger is (`at`, CSS pixels)
 * and how long the frame was (`dt`, seconds).
 */
export function createEdgeHold(): (shift: readonly [number, number], at?: { x: number; y: number }, dt?: number) => [number, number] {
  const least = [Infinity, Infinity];
  const counts = [false, false];
  let rest = { x: Infinity, y: Infinity, s: 0 };
  return (shift, at, dt = 0) => {
    if (at !== undefined) {
      if (Math.hypot(at.x - rest.x, at.y - rest.y) <= TREMBLE_PX) rest.s += dt;
      else rest = { x: at.x, y: at.y, s: 0 };
    }
    const one = (i: 0 | 1): number => {
      const deep = Math.abs(shift[i]);
      least[i] = Math.min(least[i], deep);
      const enough = Math.min(PUSH_PX, Math.max(TREMBLE_PX, (SLIDE_EDGE_PX - least[i]) / 2));
      counts[i] ||= deep === 0 || deep - least[i] >= enough || rest.s >= REST_S;
      return counts[i] ? shift[i] : 0;
    };
    return [one(0), one(1)];
  };
}
