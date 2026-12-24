// engine/context-loss.ts
// A WebGL context the browser takes away (a driver reset, a long sleep, too little video memory): the frame loop
// stops at once, and when the browser gives the context back the page loads again. Everything the table shows is on
// the server, so a reload is the whole recovery; rebuilding every texture, buffer and program in place is not tried.
//
// The same scene with the same textures may lose the context again, load after load. So the loss is kept in the browser,
// and the next load that finds it starts on «Низкое» (settings/control.ts `afterLoss`) and says so. A page that has
// drawn for CALM_MS without a loss forgets it: the load after that is an ordinary one.

import type { KeyValue } from './shell/prefs.ts';

/** Kept in localStorage from a loss until a page has drawn long enough without one. */
export const LOST_KEY = 'dnd3d-context-lost';
/** A page that keeps its context this long is well. */
export const CALM_MS = 60_000;

/** Whether the page before this one lost its context. */
export function lostBefore(kv: KeyValue): boolean {
  return kv.get(LOST_KEY) !== null;
}

export interface ContextLossHooks {
  /** Stops the frame loop. */
  stop(): void;
  /** Tells the user (the page's fatal screen). */
  lost(): void;
  /** Loads the page again (`location.reload()`). */
  reload(): void;
  /** Where a loss is kept for the next load, and the timer after which it is forgotten. */
  kv: KeyValue;
  after(fn: () => void, ms: number): () => void;
}

/** Binds the hooks to the canvas's context events; the returned function unbinds them. */
export function watchContextLoss(canvas: EventTarget, hooks: ContextLossHooks): () => void {
  let isLost = false;
  const stopCalm = hooks.after(() => hooks.kv.set(LOST_KEY, null), CALM_MS);
  const onLost = (e: Event): void => {
    // without preventDefault the browser never restores the context
    e.preventDefault();
    if (isLost) return;
    isLost = true;
    stopCalm();
    // now, not on the way back: the user may load the page again himself
    hooks.kv.set(LOST_KEY, '1');
    hooks.stop();
    hooks.lost();
  };
  const onRestored = (): void => {
    if (!isLost) return;
    hooks.reload();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  return () => {
    stopCalm();
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
  };
}
