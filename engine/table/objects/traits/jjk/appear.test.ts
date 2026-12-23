// The growth of a thing «Созидание» made, as numbers of time: from nothing at its moment, past full size and back to it,
// a glow that is gone by the end, nothing for a record that was not made or whose growth is over; the dissolve.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APPEAR_MS, appearRuns, appearT, GLOW_COLOR, glowOf, growth, STASH_GLOW_COLOR, STASH_VANISH_MS, stashVanishOf, VANISH_MS, vanishOf } from './appear.ts';

test('a made thing grows from its moment; a late page and a thing not made see it whole', () => {
  const since = 10_000;
  assert.equal(appearRuns({ made: {}, since }, since - 300), true);
  assert.equal(appearRuns({ made: {}, since }, since + APPEAR_MS - 1), true);
  assert.equal(appearRuns({ made: {}, since }, since + APPEAR_MS), false);
  assert.equal(appearRuns({ since }, since + 10), false);
  assert.equal(appearT(since, since - 50), 0);
  assert.equal(appearT(since, since + APPEAR_MS / 2), 0.5);
  assert.equal(appearT(since, since + 5 * APPEAR_MS), 1);
});

test('the growth starts at nothing, overshoots slightly and settles at full size; the glow fades out', () => {
  assert.ok(growth(0) < 0.01);
  assert.equal(growth(1), 1);
  const samples = Array.from({ length: 101 }, (_, i) => growth(i / 100));
  const peak = Math.max(...samples);
  assert.ok(peak > 1.02 && peak < 1.12, `overshoot ${peak}`);
  assert.ok(growth(0.3) > 0.5);
  assert.equal(glowOf(0), 0);
  assert.equal(glowOf(1), 0);
  assert.ok(glowOf(0.15) > 0.5);
  assert.ok(glowOf(0.9) < glowOf(0.3));
});

test('the dissolve flares, then shrinks to nothing with its glow', () => {
  assert.equal(vanishOf(0).scale, 1);
  assert.ok(vanishOf(0.2).scale > 1);
  assert.ok(vanishOf(0.99).scale < 0.01);
  assert.ok(vanishOf(0.2).glow > 0.5);
  assert.equal(vanishOf(1).glow, 0);
});

test('a thing put back into a stash: a small painting opens at it, the thing goes into it, the painting closes', () => {
  assert.equal(stashVanishOf(0).open, 0);
  assert.equal(stashVanishOf(0).scale, 1);
  assert.equal(stashVanishOf(0.25).open, 1);
  assert.ok(stashVanishOf(0.25).scale > 0.9, 'still whole while the painting opens');
  assert.ok(stashVanishOf(0.8).scale < 0.01, 'gone in before it closes');
  assert.equal(stashVanishOf(1).open, 0);
  assert.ok(STASH_VANISH_MS > VANISH_MS);
  assert.notEqual(STASH_GLOW_COLOR, GLOW_COLOR);
});
