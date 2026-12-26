// The view goes after whose turn it is, but never out from under a hand: while a pointer is pressed (a figurine carried, the
// map moved, a window dragged) or a figurine is led by the keys it waits, and goes once the hand lets go, if the turn is still his.

import type { Id } from '../../../shared/model.ts';
import type { TableStore } from '../state/store.ts';

export interface TurnCamera {
  /** The turn came to this figurine; null: to nobody. */
  turn(id: Id | null): void;
  dispose(): void;
}

/** `follows`: whether the viewer lets the view go after the turn, asked when it is about to go. */
export function createTurnCamera(root: HTMLElement, store: Pick<TableStore, 'on' | 'holding'>, follows: () => boolean, bring: (id: Id) => void): TurnCamera {
  const pressed = new Set<number>();
  let waits: Id | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = (): void => {
    if (waits === null || pressed.size > 0 || store.holding()) return;
    const id = waits;
    waits = null;
    // he may have switched it off while he held the map
    if (follows()) bring(id);
  };
  // the page puts the figurine down in the same event, or in the same change of the table
  const soon = (): void => {
    if (waits === null) return;
    clearTimeout(timer);
    timer = setTimeout(go, 0);
  };
  const down = (e: PointerEvent): void => {
    // the first finger of a new touch, or the mouse: what was not seen to go up is up
    if (e.isPrimary) pressed.clear();
    pressed.add(e.pointerId);
  };
  const up = (e: PointerEvent): void => {
    pressed.delete(e.pointerId);
    soon();
  };
  // a mouse let go outside the window tells it by its next move over the page alone; a finger or a pen tells its own end
  const move = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.buttons === 0 && pressed.has(e.pointerId)) up(e);
  };
  const blur = (): void => {
    pressed.clear();
    soon();
  };
  const on = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up]] as const;
  window.addEventListener('blur', blur);
  for (const [type, fn] of on) root.addEventListener(type, fn, { capture: true });
  const off = store.on(['moves', 'tokens'], soon);
  return {
    turn(id) {
      waits = id;
      go();
    },
    dispose() {
      waits = null;
      clearTimeout(timer);
      off();
      window.removeEventListener('blur', blur);
      for (const [type, fn] of on) root.removeEventListener(type, fn, { capture: true });
    },
  };
}
