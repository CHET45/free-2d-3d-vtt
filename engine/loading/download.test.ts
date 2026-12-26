// A download is cut off when nothing arrives for 30 s, never because the whole file takes long; what failed is told apart.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { Broken, download, insist, Missing, queueOf, STALL_MS, TooBig } from './download.ts';

/** A body that gives `chunks` pieces of `size` bytes, one every `everyMs`, then stops for good after `stopAfter` pieces. */
function body(signal: AbortSignal, o: { chunks: number; size: number; everyMs: number; stopAfter?: number }) {
  let sent = 0;
  return {
    getReader: () => ({
      read: () => new Promise<{ done: boolean; value?: Uint8Array }>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        if (sent >= o.chunks) return resolve({ done: true });
        if (o.stopAfter !== undefined && sent >= o.stopAfter) return;
        setTimeout(() => {
          sent++;
          resolve({ done: false, value: new Uint8Array(o.size) });
        }, o.everyMs);
      }),
    }),
  };
}

let answer: (signal: AbortSignal) => unknown;
const asked: string[] = [];

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  asked.length = 0;
  globalThis.fetch = (async (url: string, init: { signal: AbortSignal }) => {
    asked.push(url);
    return answer(init.signal);
  }) as unknown as typeof fetch;
});
afterEach(() => mock.timers.reset());

const ok = (signal: AbortSignal, o: Parameters<typeof body>[1], length?: number) => ({
  ok: true, status: 200, headers: new Headers(length === undefined ? {} : { 'content-length': String(length) }), body: body(signal, o),
});

/** Lets promise callbacks run, then the clock go on by `ms` in steps of `step`. */
async function pass(ms: number, step = 500): Promise<void> {
  for (let t = 0; t < ms; t += step) {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    mock.timers.tick(step);
  }
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

async function outcome<T>(p: Promise<T>): Promise<{ value?: T; err?: unknown }> {
  return p.then((value) => ({ value }), (err: unknown) => ({ err }));
}

test('a body that keeps coming for 60 s without a pause arrives whole', async () => {
  answer = (signal) => ok(signal, { chunks: 60, size: 1000, everyMs: 1000 });
  let done: { value?: Blob; err?: unknown } | null = null;
  void outcome(download('/media/slow.glb')).then((r) => (done = r));
  await pass(61_000);
  assert.ok(done, 'finished');
  const r = done as { value?: Blob; err?: unknown };
  assert.equal(r.err, undefined);
  assert.equal(r.value?.size, 60_000);
});

test('the bytes that came are told as they come, against the declared length', async () => {
  const told: Array<[number, number]> = [];
  answer = (signal) => ok(signal, { chunks: 4, size: 250, everyMs: 100 }, 1000);
  let done: { value?: Blob; err?: unknown } | null = null;
  void outcome(download('/media/hall.glb', { onBytes: (got, of) => told.push([got, of]) })).then((r) => (done = r));
  await pass(1000, 100);
  assert.equal(done!.value?.size, 1000);
  assert.deepEqual(told, [[250, 1000], [500, 1000], [750, 1000], [1000, 1000]]);
});

test('a body that stops for 30 s is cut off as a failure of the connection, not before', async () => {
  answer = (signal) => ok(signal, { chunks: 60, size: 1000, everyMs: 1000, stopAfter: 5 });
  let done: { value?: Blob; err?: unknown } | null = null;
  void outcome(download('/media/stuck.glb')).then((r) => (done = r));
  await pass(5000 + STALL_MS - 1000);
  assert.equal(done, null, 'still waiting while the silence is shorter than 30 s');
  await pass(1500);
  assert.ok((done as { err?: unknown } | null)?.err instanceof Broken);
});

test('an answer about the file is Missing; a busy server or a lost connection is Broken', async () => {
  for (const [status, kind] of [[404, Missing], [403, Missing], [503, Broken], [429, Broken], [408, Broken]] as const) {
    answer = () => ({ ok: false, status, headers: new Headers() });
    const r = await outcome(download('/media/x.glb'));
    assert.ok(r.err instanceof kind, `${status}`);
  }
  answer = () => {
    throw new TypeError('Failed to fetch');
  };
  assert.ok((await outcome(download('/media/x.glb'))).err instanceof Broken);
});

test('past the cap: refused before the body when the length is declared, else once that much came', async () => {
  answer = (signal) => ok(signal, { chunks: 4, size: 1000, everyMs: 10 }, 4000);
  const declared = await outcome(download('/media/big.glb', { maxBytes: 3000 }));
  assert.ok(declared.err instanceof TooBig);
  assert.equal((declared.err as TooBig).bytes, 4000);
  answer = (signal) => ok(signal, { chunks: 4, size: 1000, everyMs: 10 });
  const counted = outcome(download('/media/big.glb', { maxBytes: 3000 }));
  await pass(100, 10);
  const r = await counted;
  assert.ok(r.err instanceof TooBig);
  assert.equal((r.err as TooBig).bytes, 4000);
});

test('insist asks again after a pause while the connection fails, three times in all', async () => {
  let calls = 0;
  const failing = outcome(insist(async () => {
    calls++;
    throw new Broken();
  }));
  await pass(5000);
  assert.ok((await failing).err instanceof Broken);
  assert.equal(calls, 3);
  calls = 0;
  const missing = await outcome(insist(async () => {
    calls++;
    throw new Missing();
  }));
  assert.ok(missing.err instanceof Missing);
  assert.equal(calls, 1, 'an answer about the file is not asked again');
});

test('a queue runs at most n jobs at once, the others in the order they came', async () => {
  const inTurn = queueOf(2);
  const running: number[] = [];
  const order: number[] = [];
  const gates: Array<() => void> = [];
  const jobs = [0, 1, 2, 3].map((i) => inTurn(async () => {
    running.push(i);
    order.push(i);
    await new Promise<void>((go) => gates.push(go));
    running.splice(running.indexOf(i), 1);
    return i;
  }));
  await pass(0);
  assert.deepEqual(running, [0, 1]);
  gates.shift()!();
  await pass(0);
  assert.deepEqual(running, [1, 2]);
  while (gates.length > 0 || running.length > 0) {
    gates.shift()?.();
    await pass(0);
  }
  assert.deepEqual(await Promise.all(jobs), [0, 1, 2, 3]);
  assert.deepEqual(order, [0, 1, 2, 3]);
});
