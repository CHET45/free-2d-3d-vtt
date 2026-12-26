// The view goes after whose turn it is, but never out from under a hand: while a pointer is pressed (a figurine carried, the
// map moved, a window dragged) or a figurine is led by the keys it waits, and goes once the hand lets go, if the turn is still his.
// A player who has just moved or zoomed the map himself is looking at something: the view leaves him that for a while longer.

import type { Id } from '../../../shared/model.ts';
import { tapPx } from '../../input-core.ts';
import type { TableStore } from '../state/store.ts';

/** The map a player moved by hand stays where he put it for this long, ms. */
export const LOOKING_MS = 2500;

export interface TurnCamera {
  /** The turn came to this figurine; null: to nobody, or to one not to be seen, and the view does nothing that would tell. */
  turn(id: Id | null): void;
  /** The order of turns is gone: `rest` once the hand is off the map. */
  over(): void;
  /** The map was moved by the keys. */
  looks(): void;
  dispose(): void;
}

/** `follows`: whether the viewer lets the view go after the turn, asked when it is about to go. `looking`: how long the map moved by hand is left alone, ms. */
export function createTurnCamera(root: HTMLElement, store: Pick<TableStore, 'on' | 'holding'>, follows: () => boolean, bring: (id: Id) => void, looking = 0, rest: () => void = () => {}): TurnCamera {
  const pressed = new Set<number>();
  /** Where the presses on the map began and whether they moved it, and until when what the hand did to it is looked at. */
  const began = new Map<number, { x: number; y: number; moved: boolean }>();
  let until = 0;
  const onMap = (e: Event): boolean => (e.target as { tagName?: string } | null)?.tagName === 'CANVAS';
  const looks = (): void => {
    until = performance.now() + looking;
  };
  let waits: Id | null = null;
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = (): void => {
    if ((waits === null && !ended) || pressed.size > 0 || store.holding()) return;
    const left = until - performance.now();
    if (left > 0) {
      clearTimeout(timer);
      timer = setTimeout(go, left);
      return;
    }
    const id = waits;
    waits = null;
    ended = false;
    if (id === null) rest();
    // he may have switched it off while he held the map
    else if (follows()) bring(id);
  };
  // the page puts the figurine down in the same event, or in the same change of the table
  const soon = (): void => {
    if (waits === null && !ended) return;
    clearTimeout(timer);
    timer = setTimeout(go, 0);
  };
  const down = (e: PointerEvent): void => {
    // the first finger of a new touch, or the mouse: what was not seen to go up is up
    if (e.isPrimary) {
      pressed.clear();
      began.clear();
    }
    pressed.add(e.pointerId);
    if (onMap(e)) began.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
  };
  const up = (e: PointerEvent): void => {
    pressed.delete(e.pointerId);
    if (began.get(e.pointerId)?.moved) looks();
    began.delete(e.pointerId);
    soon();
  };
  // a mouse let go outside the window tells it by its next move over the page alone; a finger or a pen tells its own end
  const move = (e: PointerEvent): void => {
    const from = began.get(e.pointerId);
    // a figurine in the hand is no look at the map
    if (from && !store.holding() && Math.hypot(e.clientX - from.x, e.clientY - from.y) > tapPx({ mouse: e.pointerType === 'mouse' })) from.moved = true;
    if (e.pointerType === 'mouse' && e.buttons === 0 && pressed.has(e.pointerId)) up(e);
  };
  const wheel = (e: Event): void => {
    if (onMap(e)) looks();
  };
  const blur = (): void => {
    pressed.clear();
    began.clear();
    soon();
  };
  const on = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up]] as const;
  window.addEventListener('blur', blur);
  for (const [type, fn] of on) root.addEventListener(type, fn, { capture: true });
  root.addEventListener('wheel', wheel, { capture: true, passive: true });
  const off = store.on(['moves', 'tokens'], soon);
  return {
    turn(id) {
      waits = id;
      ended = false;
      go();
    },
    over() {
      waits = null;
      ended = true;
      go();
    },
    looks,
    dispose() {
      waits = null;
      ended = false;
      clearTimeout(timer);
      off();
      window.removeEventListener('blur', blur);
      root.removeEventListener('wheel', wheel, { capture: true });
      for (const [type, fn] of on) root.removeEventListener(type, fn, { capture: true });
    },
  };
}
