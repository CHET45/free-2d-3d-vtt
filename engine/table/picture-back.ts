// A portrait that did not load is asked for again, later each time, while the page still wants it: the folder of the
// campaign may be away for a while and come back. One series for an address, whoever waits for it: panels, name plates,
// the discs of a flat map.

const ASK_MS = 4_000;
const ASK_MAX_MS = 60_000;
/** After so long the picture is more likely gone for good than away. */
const LONG_MS = 600_000;
const ASK_LONG_MS = 300_000;

interface Waiter {
  /** Asked before each try, and again when the picture is there: whoever says no is left out. */
  wanted(): boolean;
  came(): void;
}

/** By address: who waits for it, how often it was asked for again and for how long. */
const missing = new Map<string, { by: Map<object, Waiter>; tries: number; waited: number }>();

/** Of the `error` of `face`: it gets its picture anew once there is one, and tells so by its own `load`. */
export function bringBack(face: HTMLImageElement): void {
  const src = face.getAttribute('src');
  if (!src) return;
  waitFor(src, face, {
    wanted: () => face.isConnected && face.getAttribute('src') === src,
    came() {
      face.hidden = false;
      face.src = src;
    },
  });
}

/** `key`: one place of the page, which waits for an address once. */
export function waitFor(src: string, key: object, waiter: Waiter): void {
  const known = missing.get(src);
  if (known) return void known.by.set(key, waiter);
  missing.set(src, { by: new Map([[key, waiter]]), tries: 0, waited: 0 });
  ask(src);
}

/** By a picture apart: one hidden and lazy loads nothing by itself, and twenty of one face are asked for once. */
function ask(src: string): void {
  const m = missing.get(src)!;
  const pause = m.waited >= LONG_MS ? ASK_LONG_MS : Math.min(ASK_MAX_MS, ASK_MS * 2 ** m.tries++);
  m.waited += pause;
  setTimeout(() => {
    for (const [key, x] of m.by) if (!x.wanted()) m.by.delete(key);
    if (m.by.size === 0) return void missing.delete(src);
    const probe = new Image();
    probe.onerror = () => ask(src);
    probe.onload = () => {
      missing.delete(src);
      // a face may have got another portrait while this one was on its way
      for (const x of m.by.values()) if (x.wanted()) x.came();
    };
    probe.src = src;
  }, pause);
}
