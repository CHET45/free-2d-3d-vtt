// Long work in steps: a generator yields between its steps; a tool drains it at once, a page runs it in slices of time
// and lets the browser draw (the loading screen moves on) between them.

/** Runs every step at once; the generator's result. */
export function drain<T>(steps: Generator<unknown, T, void>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * A task of its own for what follows: the browser may draw first. Not a timer: a page in the background gets its
 * timers once a second at best, and messages at once. Not `scheduler.yield()` either: what it continues comes before
 * the page's other tasks, so the timers and frames of the loading screen waited for the whole of the work.
 */
export function nextTask(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
}

/** Under this a slice of steps lets a 60 Hz screen miss no more than two frames. */
export const SLICE_MS = 30;

/** The steps for as long as they are `wanted`; null once nobody waits for their result any more. */
export function* whileWanted<T>(steps: Generator<unknown, T, void>, wanted: () => boolean): Generator<void, T | null, void> {
  while (wanted()) {
    const r = steps.next();
    if (r.done) return r.value;
    yield;
  }
  return null;
}

/** Runs the steps in slices of about `sliceMs`, a task each. */
export async function runSliced<T>(steps: Generator<unknown, T, void>, sliceMs = SLICE_MS, now = () => performance.now()): Promise<T> {
  let from = now();
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (now() - from < sliceMs) continue;
    await nextTask();
    from = now();
  }
}
