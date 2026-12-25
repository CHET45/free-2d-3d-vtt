// Which track of a list plays at a moment: the same answer on the server and on every page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AssetId } from './model.ts';
import type { SoundTrack } from './protocol.ts';
import { AHEAD_MS, heardOf, nextChange, playing } from './sound.ts';

const A = `${'d4'.repeat(10)}.mp3` as AssetId;
const B = `${'e5'.repeat(10)}.ogg` as AssetId;
const C = `${'f6'.repeat(10)}.m4a` as AssetId;
const LIST = { items: [{ asset: A, ms: 10_000 }, { asset: B, ms: 20_000 }, { asset: C, ms: 30_000 }], shuffle: true, order: [2, 0, 1], at: 0 };
const S: SoundTrack = { asset: C, t0: 1_000, loop: true, volume: 0.7, list: LIST };
const at = (s: SoundTrack): [AssetId | null, number, number | undefined] => [s.asset, s.t0, s.list?.at];

test('the list moves on at the end of each track in its order, and round again', () => {
  assert.equal(playing(S, 30_999), S, 'still the first track: nothing changes');
  assert.deepEqual(at(playing(S, 31_000)), [A, 31_000, 1]);
  assert.deepEqual(at(playing(S, 45_000)), [B, 41_000, 2]);
  assert.deepEqual(at(playing(S, 61_000)), [C, 61_000, 0]);
  assert.deepEqual(at(playing(S, 1_000 + 60_000 * 1_000 + 35_000)), [A, 1_000 + 60_000 * 1_000 + 30_000, 1], 'a thousand rounds later, at once');
  assert.deepEqual(playing(playing(S, 45_000), 70_000), playing(S, 70_000), 'from any place the same answer');
  assert.equal(nextChange(S), 31_000);
});

test('a list that does not start again stays on its last track; one track or none never moves', () => {
  const once = { ...S, loop: false };
  assert.deepEqual(at(playing(once, 500_000)), [B, 41_000, 2]);
  assert.equal(nextChange(playing(once, 500_000)), null);
  const single: SoundTrack = { asset: A, t0: 0, loop: true, volume: 1 };
  assert.equal(playing(single, 1e9), single);
  const off = { ...S, list: { ...LIST, at: -1 } };
  assert.equal(playing(off, 1e9), off);
  assert.equal(nextChange(off), null);
});

test('everybody but the GM is told one track, and the next shortly before it; from it a page turns at the same moment', () => {
  const s: SoundTrack = { ...S, list: { ...LIST, items: LIST.items.map((i) => ({ ...i, ms: i.ms * 10 })) } };
  const end = 1_000 + 300_000;
  assert.deepEqual(heardOf(s, end - AHEAD_MS - 1), { asset: C, t0: 1_000, loop: false, volume: 0.7 });
  const told = heardOf(s, end - AHEAD_MS);
  assert.deepEqual(told, { asset: C, t0: 1_000, loop: false, volume: 0.7, next: { asset: A, t0: end } });
  assert.equal(nextChange(told), end);
  assert.equal(playing(told, end - 1), told);
  assert.deepEqual(playing(told, end), heardOf(s, end), 'the page is where the server is');
  assert.equal(heardOf({ ...s, loop: false }, end + 250_000).next, undefined, 'nothing after the last');
  const idle: SoundTrack = { ...s, asset: null, list: { ...s.list!, at: -1 } };
  assert.deepEqual(heardOf(idle, end), { asset: null, t0: 1_000, loop: true, volume: 0.7 }, 'a list that does not play is not there');
  const single: SoundTrack = { asset: A, t0: 0, loop: true, volume: 1 };
  assert.deepEqual(heardOf(single, end), single);
});
