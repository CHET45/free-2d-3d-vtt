// The server's clock as this page knows it. One per page; nothing else measures an offset.

export interface ServerClock {
  /** Server clock, ms. Before the first measurement it is the local clock. */
  now(): number;
  readonly synced: boolean;
  /** Resolves after the first successful measurement; at once when already synced. */
  whenSynced(): Promise<void>;
  /** Measure now. The wiring calls it on every connect; it also repeats by itself every 60 s. */
  measure(): Promise<void>;
  dispose(): void;
}

const SAMPLES = 5;
/** Two clocks drift apart over an evening; a fresh measurement now and then keeps every screen on the same moment. */
const REPEAT_MS = 60_000;

interface Sample { rtt: number; offset: number }

/**
 * `ping` resolves with the server's Date.now() (the `time` event). Five samples, the shortest round trip wins.
 * The base is performance.timeOrigin + performance.now(), so a change of the system clock does not move it.
 */
export function createServerClock(ping: () => Promise<number>): ServerClock {
  const base = (): number => performance.timeOrigin + performance.now();
  let offset = 0;
  let synced = false;
  let disposed = false;
  // Each caller of measure() wants a measurement taken after its call: while runs follow one another, every caller waits
  // for the last of them, and `again` marks the run in flight as overtaken by a later call.
  let busy: Promise<void> | null = null;
  let again = false;
  let markSynced = (): void => {};
  const ready = new Promise<void>((resolve) => (markSynced = resolve));

  async function sample(): Promise<Sample | null> {
    const t0 = base();
    let answer: unknown;
    try {
      answer = await ping();
    } catch {
      // a lost sample: the others decide
      return null;
    }
    const t1 = base();
    // a server that refuses the ping answers with something else, and a NaN offset would spoil every later time
    if (typeof answer !== 'number' || !Number.isFinite(answer)) return null;
    return { rtt: t1 - t0, offset: answer - (t0 + t1) / 2 };
  }

  async function run(): Promise<Sample | null> {
    let best: Sample | null = null;
    // the rest of an overtaken run would only be thrown away
    for (let i = 0; i < SAMPLES && !disposed && !again; i++) {
      const s = await sample();
      if (s && (best === null || s.rtt < best.rtt)) best = s;
    }
    return best;
  }

  async function runs(): Promise<void> {
    try {
      do {
        again = false;
        const best = await run();
        // The wiring calls measure() on connect, so an overtaken run may have pinged while the link was down: socket.io
        // keeps such a ping in its buffer and sends it on connect, its round trip counts the wait, and its offset is off
        // by half of it.
        if (best !== null && !again && !disposed) {
          offset = best.offset;
          if (!synced) {
            synced = true;
            markSynced();
          }
        }
      } while (again && !disposed);
    } finally {
      busy = null;
    }
  }

  const clock: ServerClock = {
    now: () => base() + offset,
    get synced() {
      return synced;
    },
    whenSynced: () => ready,
    measure() {
      if (disposed) return Promise.resolve();
      if (busy) again = true;
      return (busy ??= runs());
    },
    dispose() {
      disposed = true;
      clearInterval(timer);
    },
  };
  // the minute's measurement only keeps drift away, so whatever run is in flight serves it
  const timer = setInterval(() => {
    if (!disposed) busy ??= runs();
  }, REPEAT_MS);
  return clock;
}
