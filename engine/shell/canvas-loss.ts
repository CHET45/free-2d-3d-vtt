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
/** So many loads in a row that ended so, and the next one only says it. */
export const STUCK_TRIES = 2;
/** Kept in the tab while loads end so. */
export const STUCK_KEY = 'dnd3d-canvas-stuck';
/** A page that keeps its canvases this long is well. */
export const CALM_MS = 60_000;
/** A page dark for want of a canvas tries for one again so soon, then after RETRY_MS, then each time twice as late, up to RETRY_MAX_MS. */
export const RETRY_SOON_MS = 500;
export const RETRY_MS = 4_000;
export const RETRY_MAX_MS = 30_000;
/** By then a page that has a canvas again has drawn with it. */
const SETTLE_MS = 1_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Whether a page whose canvases did not come back is worth another load; counts it. */
export function worthReload(store: () => Store): boolean {
  try {
    const kv = store();
    const n = Number(kv.getItem(STUCK_KEY)) || 0;
    if (n >= STUCK_TRIES) return false;
    kv.setItem(STUCK_KEY, String(n + 1));
    return true;
  } catch {
    // nothing can be counted: better words than a page that loads for ever
    return false;
  }
}

/** The page drew long enough without a loss. */
export function forgetStuck(store: () => Store): void {
  try {
    store().removeItem(STUCK_KEY);
  } catch {
    /* nothing was kept */
  }
}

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

/**
 * Whatever brings a page back before somebody's eyes makes its pictures anew: Safari and Firefox may take them without
 * an event. Once per page.
 */
export function watchReturn(): void {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') forgetAside();
  });
  window.addEventListener('pageshow', forgetAside);
  // a browser that tells of a lost canvas needs no guess at every change of the window
  if (!('oncontextlost' in window)) (window as Window).addEventListener('focus', forgetAside);
}

let short = false;
let shortTold = false;
let retrying = false;
const heard = new Set<() => void>();
const tellShort = (): void => {
  if (short === shortTold) return;
  shortTold = short;
  for (const fn of [...heard]) fn();
};

/** Whether the page is dark because the device gives it no canvas for the fog. */
export const starved = (): boolean => shortTold;
/** `fn` is called when that changes. */
export function onStarved(fn: () => void): () => void {
  heard.add(fn);
  return () => void heard.delete(fn);
}
/** How many tries in a row left it dark. */
let fails = 0;
/** A painter of the fog had no canvas to put it together on and left the map dark: the page tries again, and says so when that fails too. */
export function noCanvas(): void {
  short = true;
  if (retrying) return;
  retrying = true;
  fails++;
  if (fails > 1) tellShort();
  setTimeout(() => {
    retrying = false;
    short = false;
    forgetAside();
    setTimeout(() => {
      if (short) return;
      fails = 0;
      tellShort();
    }, SETTLE_MS);
  }, fails === 1 ? RETRY_SOON_MS : Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (fails - 2)));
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
  /** All are back and empty: to be drawn anew, still unseen. */
  back(): void;
  /** All are drawn again and stayed: the picture may be seen. */
  shown(): void;
  /** Whether the browser says that a canvas is gone, though its event is still on the way. */
  gone(canvas: EventTarget): boolean;
  /** They did not come back, and the page is looked at. Gives back what takes its words off again: a browser may return them later still. */
  stuck(): (() => void) | undefined;
  after(fn: () => void, ms: number): () => void;
  visible(): boolean;
  /** `fn` whenever somebody looks at the page again. */
  looked(fn: () => void): () => void;
}

export interface CanvasWatch {
  /** After every drawn frame, before the browser shows it: true when one frame more is wanted. */
  drawn(): boolean;
  stop(): void;
}

/** Frames drawn with every canvas in place before the picture is seen again: some browsers find out only as they lay a frame. */
const SURE_FRAMES = 2;

/** Watches the canvases of one picture. */
export function watchCanvasLoss(canvases: readonly EventTarget[], hooks: CanvasLossHooks): CanvasWatch {
  const gone = new Set<EventTarget>();
  let unseen = 0;
  let cancel: (() => void) | null = null;
  let unsay: (() => void) | undefined;
  const wait = (): void => {
    cancel = hooks.after(() => {
      // a page nobody looks at is given nothing back until it is
      if (hooks.visible()) unsay ??= hooks.stuck();
      else wait();
    }, STUCK_MS);
  };
  // the browser gives back from now on, not from the loss
  const offLooked = hooks.looked(() => {
    if (gone.size === 0) return;
    cancel?.();
    wait();
  });
  const lost = (c: EventTarget): void => {
    if (gone.has(c)) return;
    gone.add(c);
    if (gone.size > 1) return;
    hooks.lost();
    cancel?.();
    wait();
  };
  const offs = canvases.map((c) => {
    const onLost = (): void => lost(c);
    const onBack = (): void => {
      if (!gone.delete(c) || gone.size > 0) return;
      cancel?.();
      cancel = null;
      turn++;
      unseen = SURE_FRAMES;
      hooks.back();
    };
    c.addEventListener('contextlost', onLost);
    c.addEventListener('contextrestored', onBack);
    return () => {
      c.removeEventListener('contextlost', onLost);
      c.removeEventListener('contextrestored', onBack);
    };
  });
  return {
    drawn() {
      for (const c of canvases) if (hooks.gone(c)) lost(c);
      if (gone.size > 0 || unseen === 0) return false;
      if (--unseen > 0) return true;
      hooks.shown();
      unsay?.();
      unsay = undefined;
      return false;
    },
    stop() {
      cancel?.();
      offLooked();
      for (const off of offs) off();
    },
  };
}
