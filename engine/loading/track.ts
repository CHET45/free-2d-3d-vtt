// engine/loading/track.ts
// The one place downloads report to the loading screen: models and pictures call `trackLoad` on their promise; while
// the screen is up its core counts them, afterwards nothing listens and the call only hands the promise back.

let sink: ((p: Promise<unknown>) => void) | null = null;

export function trackLoad<T>(p: Promise<T>): Promise<T> {
  sink?.(p);
  return p;
}

/** The loading screen listens; the returned function stops it. */
export function listenLoads(fn: (p: Promise<unknown>) => void): () => void {
  sink = fn;
  return () => {
    if (sink === fn) sink = null;
  };
}
