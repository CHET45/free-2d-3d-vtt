// For `node --test`: the long timers of a page (a note that goes away after ten seconds) do not hold the process of a test
// file after its last test, as no browser waits for them either. A test that itself waits for one uses mock timers.

const plain = globalThis.setTimeout;
globalThis.setTimeout = Object.setPrototypeOf((fn, ms, ...more) => {
  const timer = plain(fn, ms, ...more);
  return ms >= 1000 ? timer.unref() : timer;
}, plain);
