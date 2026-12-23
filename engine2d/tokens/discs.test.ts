// The painted discs: one painting for many frames, a new one when the look or the size at rest changes, a cap on memory.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDiscs } from './discs.ts';

function stage(maxPixels?: number) {
  const painted: Array<[string, number]> = [];
  const copied: number[] = [];
  const context = { translate() {}, scale() {}, save() {}, restore() {} };
  const discs = createDiscs({ maxPixels, make: () => ({ width: 0, height: 0, getContext: () => context }) as unknown as HTMLCanvasElement });
  const g = { ...context, drawImage: (_c: unknown, _x: number, _y: number, side: number) => copied.push(side) } as unknown as CanvasRenderingContext2D;
  const draw = (key: string, r: number, loose = false, dpr = 1) =>
    discs.draw(g, { key, paint: (_g, at) => void painted.push([key, at]) }, 0, 0, r, dpr, loose);
  return { painted, copied, draw, discs };
}

test('a disc is painted once for many frames, and anew when its look changes', () => {
  const s = stage();
  for (let i = 0; i < 5; i++) s.draw('mira', 20);
  assert.deepEqual(s.painted, [['mira', 20]]);
  assert.equal(s.copied.length, 5);
  s.draw('mira red', 20);
  assert.equal(s.painted.length, 2);
});

test('while the view moves a disc of a near size is stretched; at rest it is painted at its own size; dpr counts', () => {
  const s = stage();
  s.draw('mira', 20);
  s.draw('mira', 25, true);
  assert.equal(s.painted.length, 1);
  assert.ok(s.copied[1] > s.copied[0], 'stretched to the size asked for');
  s.draw('mira', 25);
  assert.deepEqual(s.painted.at(-1), ['mira', 25]);
  s.draw('mira', 60, true);
  assert.deepEqual(s.painted.at(-1), ['mira', 60], 'too far a stretch is painted anew even on the move');
  s.draw('mira', 60, false, 2);
  assert.equal(s.painted.length, 4, 'a denser screen wants more pixels');
});

test('the memory has a cap: the disc unused the longest goes first; a huge disc is not kept at all', () => {
  const s = stage(3 * 50 * 50);
  for (const key of ['a', 'b', 'c']) s.draw(key, 20);
  s.draw('a', 20);
  s.draw('d', 20);
  s.painted.length = 0;
  s.draw('a', 20);
  assert.deepEqual(s.painted, [], 'used lately');
  s.draw('b', 20);
  assert.equal(s.painted.length, 1);
  assert.ok(s.discs.pixels() <= 3 * 50 * 50);
  const before = s.discs.pixels();
  s.draw('giant', 900);
  assert.equal(s.discs.pixels(), before);
  assert.deepEqual(s.painted.at(-1), ['giant', 900]);
});
