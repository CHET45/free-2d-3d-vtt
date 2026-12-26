// The pictures of flat canvases, taken by the browser (the video process was killed while a phone slept or the memory
// ran out). Every canvas comes back empty, the ones kept aside too, and nobody draws them anew by itself: the map stood
// blank, then without its fog and its figurines, so that a player saw what the fog hides. The page hides its canvases
// from the loss until all of them are back; what is kept aside is made anew by its owner, who asks `canvasTurn()`.
//
// One canvas kept aside may go alone, and some browsers take pictures from a page that slept without a word. So every
// canvas aside is watched too (`aside`), a page looked at again makes all of them anew (`forgetAside`), and the fog
// asks before it lays a picture (`isWhole`): what is not surely there is dark.

/** A browser that gave nothing back by then is not going to: the page loads again. */
export const STUCK_MS = 10_000;

let turn = 0;
const dead = new WeakSet<object>();
const redraws = new Set<() => void>();
/** Grows with every loss: a picture kept on a canvas under another number is gone. */
export const canvasTurn = (): number => turn;

/** Every picture kept aside is made anew, and the page draws again with them. */
export function forgetAside(): void {
  turn++;
  for (const fn of [...redraws]) fn();
}

/** `fn` draws the page again after a picture kept aside was lost. */
export function onAsideLost(fn: () => void): () => void {
  redraws.add(fn);
  return () => void redraws.delete(fn);
}

/** Watches a canvas kept aside: one the browser took is never trusted again, though it comes back, empty. */
export function aside<C extends HTMLCanvasElement>(canvas: C): C {
  canvas.addEventListener?.('contextlost', () => {
    dead.add(canvas);
    forgetAside();
  }, { once: true });
  return canvas;
}

/** Whether what was drawn there is surely still there. */
export function isWhole(g: CanvasRenderingContext2D | null): g is CanvasRenderingContext2D {
  return g !== null && !dead.has(g.canvas) && g.isContextLost?.() !== true;
}

export interface CanvasLossHooks {
  /** The first canvas is gone: what the others show is not whole. */
  lost(): void;
  /** All are back and empty: to be drawn anew. */
  back(): void;
  /** They did not come back, and the page is looked at. */
  stuck(): void;
  after(fn: () => void, ms: number): () => void;
  visible(): boolean;
}

/** Watches the canvases of one picture; the returned function stops it. */
export function watchCanvasLoss(canvases: readonly EventTarget[], hooks: CanvasLossHooks): () => void {
  const gone = new Set<EventTarget>();
  let cancel: (() => void) | null = null;
  const wait = (): void => {
    cancel = hooks.after(() => {
      // a page nobody looks at is given nothing back until it is
      if (hooks.visible()) hooks.stuck();
      else wait();
    }, STUCK_MS);
  };
  const offs = canvases.map((c) => {
    const onLost = (): void => {
      gone.add(c);
      if (gone.size > 1) return;
      hooks.lost();
      cancel?.();
      wait();
    };
    const onBack = (): void => {
      if (!gone.delete(c) || gone.size > 0) return;
      cancel?.();
      cancel = null;
      turn++;
      hooks.back();
    };
    c.addEventListener('contextlost', onLost);
    c.addEventListener('contextrestored', onBack);
    return () => {
      c.removeEventListener('contextlost', onLost);
      c.removeEventListener('contextrestored', onBack);
    };
  });
  return () => {
    cancel?.();
    for (const off of offs) off();
  };
}
