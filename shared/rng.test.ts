import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hash32, mulberry32 } from './rng.ts';

// Recorded from the engine before the function moved here: every scene's procedural look depends on these numbers.
const ENGINE_SEQUENCES: Array<[number, number[]]> = [
  [1, [0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741, 0.9683778982143849]],
  [1337, [0.1844118325971067, 0.18998925131745636, 0.8104719922412187, 0.6437488221563399, 0.430774615611881]],
  [0, [0.26642920868471265, 0.0003297457005828619, 0.2232720274478197, 0.1462021479383111, 0.46732782293111086]],
  [-7, [0.43306733411736786, 0.32539576734416187, 0.5442695003002882, 0.48018999374471605, 0.048719558166339993]],
  [0x9e3779b9, [0.3588899802416563, 0.10590326134115458, 0.675290479324758, 0.9179345588199794, 0.10157715040259063]],
];

test('mulberry32 gives the sequence the engine always gave', () => {
  for (const [seed, expected] of ENGINE_SEQUENCES) {
    const rnd = mulberry32(seed);
    assert.deepEqual(expected.map(() => rnd()), expected, `seed ${seed}`);
  }
});

test('mulberry32 takes the integer part of a seed and stays inside [0, 1)', () => {
  const whole = mulberry32(2);
  const fraction = mulberry32(2.9);
  for (let i = 0; i < 2000; i++) {
    const v = whole();
    assert.equal(fraction(), v);
    assert.ok(v >= 0 && v < 1);
  }
});

test('two sequences from one seed do not share state', () => {
  const a = mulberry32(42);
  const first = [a(), a(), a()];
  const b = mulberry32(42);
  a();
  assert.deepEqual([b(), b(), b()], first);
});

test('hash32 is MurmurHash3 over the parts as 32-bit words', () => {
  assert.equal(hash32(), 0);
  assert.equal(hash32(0), 0x2362f9de);
  assert.equal(hash32(-1), 0x76293b50);
  assert.equal(hash32(0xffffffff), 0x76293b50);
  assert.equal(hash32(0x87654321), 0xf55b516b);
});

test('hash32 answers with a uint32 for any numbers', () => {
  for (const parts of [[1], [-1, -2, -3], [0xffffffff, 0x80000000], [1e12, 7], [12345, 0, 0, 0]]) {
    const h = hash32(...parts);
    assert.ok(Number.isInteger(h) && h >= 0 && h <= 0xffffffff, `${parts}`);
    assert.equal(hash32(...parts), h);
  }
});

test('hash32 depends on the order and on the number of parts', () => {
  assert.notEqual(hash32(1, 2), hash32(2, 1));
  assert.notEqual(hash32(5), hash32(5, 0));
  assert.notEqual(hash32(0), hash32(0, 0));
});

test('neighbouring inputs land far apart', () => {
  const seen = new Set<number>();
  for (let block = 0; block < 32; block++) {
    for (let repeat = 0; repeat < 32; repeat++) seen.add(hash32(77, block, repeat, -1));
  }
  assert.equal(seen.size, 32 * 32);
  let flipped = 0;
  for (let i = 0; i < 256; i++) {
    let diff = hash32(i) ^ hash32(i + 1);
    while (diff) {
      flipped += diff & 1;
      diff >>>= 1;
    }
  }
  const average = flipped / 256;
  assert.ok(average > 12 && average < 20, `average bit flips ${average}`);
});
