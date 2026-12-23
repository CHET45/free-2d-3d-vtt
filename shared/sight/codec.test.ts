import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mulberry32 } from '../rng.ts';
import { applyDiff, decodeIds, diffIds, encodeIds, unionIds } from './codec.ts';

const ids = (...v: number[]): Uint32Array => Uint32Array.from(v);

test('round trip: empty, single, runs, scattered, large ids', () => {
  for (const set of [ids(), ids(0), ids(5), ids(1, 2, 3, 4, 10, 11, 12, 1000), ids(4_000_000_000)]) {
    assert.deepEqual([...decodeIds(encodeIds(set))], [...set]);
  }
});

test('long runs pack into a few bytes; dense scatter into a bitset', () => {
  const run = Uint32Array.from({ length: 50_000 }, (_, i) => 1000 + i);
  const packed = encodeIds(run);
  assert.ok(packed.length < 10, `run took ${packed.length} bytes`);
  assert.deepEqual([...decodeIds(packed)], [...run]);

  const rnd = mulberry32(8);
  const scatter: number[] = [];
  for (let i = 0; i < 80_000; i++) if (rnd() < 0.5) scatter.push(i);
  const s = Uint32Array.from(scatter);
  const bytes = encodeIds(s);
  // A bitset of 80 000 ids is 10 000 bytes; runs of a coin toss would be far more
  assert.ok(bytes.length <= 10_001 + 8, `scatter took ${bytes.length} bytes`);
  assert.deepEqual([...decodeIds(bytes)], scatter);
});

test('random sets of every density survive the round trip', () => {
  const rnd = mulberry32(21);
  for (const density of [0.001, 0.05, 0.3, 0.7, 0.99]) {
    const set: number[] = [];
    for (let i = 0; i < 20_000; i++) if (rnd() < density) set.push(i * 3);
    assert.deepEqual([...decodeIds(encodeIds(Uint32Array.from(set)))], set, `density ${density}`);
  }
});

test('the diff of two sets applied to the first gives the second', () => {
  const prev = ids(1, 2, 3, 7, 9, 20);
  const next = ids(2, 3, 4, 9, 21, 22);
  const d = diffIds(prev, next);
  assert.deepEqual([...d.added], [4, 21, 22]);
  assert.deepEqual([...d.removed], [1, 7, 20]);
  assert.deepEqual([...applyDiff(prev, d)], [...next]);
  const same = diffIds(next, next);
  assert.equal(same.added.length + same.removed.length, 0);
});

test('union merges sorted sets', () => {
  assert.deepEqual([...unionIds(ids(1, 4, 9), ids(2, 4, 10))], [1, 2, 4, 9, 10]);
  assert.deepEqual([...unionIds(ids(), ids(3))], [3]);
});

test('unsorted or duplicate input is refused', () => {
  assert.throws(() => encodeIds(ids(3, 1)));
  assert.throws(() => encodeIds(ids(1, 1)));
  assert.throws(() => decodeIds(Uint8Array.from([9])));
  // A bound refuses a run that would allocate past it
  assert.throws(() => decodeIds(encodeIds(Uint32Array.from({ length: 100 }, (_, i) => i)), 50));
  assert.deepEqual([...decodeIds(encodeIds(ids(3, 9)), 9)], [3, 9]);
});
