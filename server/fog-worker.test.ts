// The thread of the fog (server/fog-worker.ts), started and stopped as the server does.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openCells } from './fog-worker.ts';

const FLOOR = new Float32Array([-6, 0, -6, -6, 0, 6, 6, 0, 6, -6, 0, -6, 6, 0, 6, 6, 0, -6]);

/** Starts the thread, has it pack without a pause, and stops it `ms` after its first packed answer. */
async function stopWhilePacking(ms: number, how: 'close' | 'kill'): Promise<string[]> {
  const link = openCells({ thread: true });
  const ends: string[] = [];
  link.onExit((why) => ends.push(why));
  const packed = new Promise<void>((done) => link.onMessage((m) => {
    if (m.t === 'packed') done();
  }));
  link.post({ t: 'build', cellsId: 'a', hash: 'h', triangles: FLOOR.slice(), occluders: [], splitters: [], parts: [] });
  for (let i = 0; i < 300; i++) link.post({ t: 'copy', from: 'c', as: `c${i}`, tell: false });
  for (let seq = 0; seq < 400; seq++) link.post({ t: 'pack', seq });
  await packed;
  await new Promise((r) => setTimeout(r, ms));
  await link[how]();
  return ends;
}

test('a thread stopped while it packs the explored space does not take the process with it', { timeout: 60_000 }, async () => {
  for (let round = 0; round < 6; round++) {
    const ends = await Promise.all([0, 1, 2, 3].map((k) => stopWhilePacking((round * 4 + k) % 7, k % 2 ? 'close' : 'kill')));
    // a kill is told as a crash is, a close is not
    assert.deepEqual(ends.map((e) => e.length), [1, 0, 1, 0]);
  }
});
