// engine/loading/track.ts
// The one place downloads report to the loading screen: models and pictures call `trackLoad` on their promise; while
// the screen is up its core counts them, afterwards nothing listens and the call only hands the promise back. Something
// else stands in for a picture that is late (a letter for a portrait), so those hold the screen no longer than PICTURE_MS
// after the last load that ended: on a slow link they all come late, a busy computer is silent for seconds, and a picture that
// never comes keeps nobody for good.

let sink: ((p: Promise<unknown>) => void) | null = null;
const PICTURE_MS = 15_000;
/** Loads on their way that nothing stands in for. */
let whole = 0;
/** performance.now() of the last load that ended. */
let ended = 0;

export function trackLoad<T>(p: Promise<T>): Promise<T> {
  if (!sink) return p;
  sink(p);
  whole++;
  const end = (): void => {
    whole--;
    ended = performance.now();
  };
  p.then(end, end);
  return p;
}

/** The same for the picture of a map, which nothing stands in for (or of a floor of it). */
export function trackMap(img: HTMLImageElement): void {
  if (!sink) return;
  void trackLoad(new Promise<void>((done) => {
    for (const end of ['load', 'error']) img.addEventListener(end, () => done(), { once: true });
  }));
}

/** The same for a picture that something stands in for. */
export function trackPicture(img: HTMLImageElement): void {
  if (!sink) return;
  const since = performance.now();
  sink(new Promise<void>((done) => {
    const look = (): void => {
      const left = whole > 0 ? PICTURE_MS : PICTURE_MS - (performance.now() - Math.max(since, ended));
      if (left <= 0) done();
      else late = setTimeout(look, left);
    };
    let late = setTimeout(look, PICTURE_MS);
    for (const end of ['load', 'error']) {
      img.addEventListener(end, () => {
        clearTimeout(late);
        ended = performance.now();
        done();
      }, { once: true });
    }
  }));
}

/** The loading screen listens; the returned function stops it. */
export function listenLoads(fn: (p: Promise<unknown>) => void): () => void {
  sink = fn;
  return () => {
    if (sink === fn) sink = null;
  };
}
