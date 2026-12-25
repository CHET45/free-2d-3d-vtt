// The worker thread of the fog: it owns the cell table and the explored space (server/fog-cells.ts) and answers the
// main thread's messages in order. `openCells` starts it, or runs the same engine on the caller's thread (tests, and a
// server whose worker could not start): the main thread only ever posts messages and reads answers.

import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { deflateRawSync } from 'node:zlib';
import { createCellEngine } from './fog-cells.ts';
import type { FromCells, ToCells } from './fog-cells.ts';

/**
 * The gate of the thread, one number the two threads share. A thread stopped while node:zlib makes its stream takes the
 * whole process with it («close before init», Node 22 and 24), so it packs only through the gate, and nobody stops it
 * while it packs.
 */
const FREE = 0;
const PACKING = 1;
const STOPPED = 2;

/** An answer as it leaves the cells' thread: packed keys deflated there, so the main thread only joins them. */
function finish(m: FromCells): FromCells {
  if (m.t !== 'packed') return m;
  return { ...m, chars: m.chars.map((c) => ({ ...c, bytes: new Uint8Array(deflateRawSync(c.bytes)) })) };
}

/** The buffers of an answer, moved to the other thread instead of copied. */
function moved(m: FromCells): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  const add = (a: ArrayBufferView) => {
    if (a.buffer instanceof ArrayBuffer && !out.includes(a.buffer)) out.push(a.buffer);
  };
  if (m.t === 'ready') {
    add(m.cellPart);
    add(m.keys);
    add(m.centres);
    for (const e of m.explored) add(e.bits);
  } else if (m.t === 'seen') {
    add(m.visible);
    add(m.added);
  } else if (m.t === 'copied') {
    add(m.bits);
  } else if (m.t === 'packed') {
    for (const c of m.chars) add(c.bytes);
  }
  return out;
}

if (!isMainThread && parentPort !== null) {
  const port = parentPort;
  const gate = workerData as Int32Array;
  const engine = createCellEngine();
  const packed = (r: FromCells): FromCells => {
    if (r.t !== 'packed') return r;
    // the thread is being stopped: it waits for its end here
    if (Atomics.compareExchange(gate, 0, FREE, PACKING) !== FREE) Atomics.wait(gate, 0, STOPPED);
    try {
      return finish(r);
    } finally {
      Atomics.store(gate, 0, FREE);
    }
  };
  port.on('message', (m: ToCells) => {
    for (const r of engine.handle(m)) {
      const out = packed(r);
      port.postMessage(out, moved(out));
    }
  });
}

export interface CellLink {
  /** `transfer`: buffers of the message to move rather than copy (the triangles of a build). */
  post(m: ToCells, transfer?: ArrayBuffer[]): void;
  onMessage(fn: (m: FromCells) => void): void;
  /** Called when the worker died; the link is dead after it. */
  onExit(fn: (why: string) => void): void;
  close(): Promise<void>;
  /** The thread dies as a crash would (its exit is told): the watchdog of a silent worker, and the tests. */
  kill(): Promise<void>;
  readonly thread: boolean;
}

/** The cell engine in its own thread (`thread` true, the server) or on this one, answering on a later turn (tests). */
export function openCells(o: { thread: boolean }): CellLink {
  const listeners: Array<(m: FromCells) => void> = [];
  const exits: Array<(why: string) => void> = [];
  const deliver = (m: FromCells) => {
    for (const fn of listeners) fn(m);
  };
  if (!o.thread) {
    const engine = createCellEngine();
    let closed = false;
    let queue = Promise.resolve();
    return {
      thread: false,
      post(m) {
        // one at a time and never inside the caller's turn, as a worker answers
        queue = queue.then(() => new Promise<void>((resolve) => setImmediate(() => {
          if (!closed) for (const r of engine.handle(m)) deliver(finish(r));
          resolve();
        })));
      },
      onMessage: (fn) => void listeners.push(fn),
      onExit: (fn) => void exits.push(fn),
      async close() {
        closed = true;
        await queue;
      },
      async kill() {
        closed = true;
        await queue;
        for (const fn of exits) fn('killed');
      },
    };
  }
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(new URL('./fog-worker.ts', import.meta.url), { workerData: gate });
  let alive = true;
  let ended = false;
  worker.on('exit', () => { ended = true; });
  /** Ends the thread wherever it is, but for a moment of packing, which it is let to finish. */
  const stop = async (): Promise<void> => {
    while (!ended && Atomics.compareExchange(gate, 0, FREE, STOPPED) === PACKING) await new Promise((r) => setTimeout(r, 1));
    await worker.terminate();
  };
  worker.on('message', (m: FromCells) => deliver(m));
  const died = (why: string) => {
    if (!alive) return;
    alive = false;
    for (const fn of exits) fn(why);
  };
  worker.on('error', (e) => died(e instanceof Error ? e.message : String(e)));
  worker.on('exit', (code) => died(`exit ${code}`));
  return {
    thread: true,
    post(m, transfer) {
      if (alive) worker.postMessage(m, transfer ?? []);
    },
    onMessage: (fn) => void listeners.push(fn),
    onExit: (fn) => void exits.push(fn),
    async close() {
      alive = false;
      await stop();
    },
    async kill() {
      // alive stays true: the exit is told as a crash
      await stop();
    },
  };
}
