// The manifestation of a summoned figurine and its return into its caller, as numbers of time: nothing before the mark's
// moment, whole after it and for a late page, its chrome last; the return pulls it into the caller and fades it out.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MANIFEST_MS, manifestAt, manifestRuns, returnAt } from './manifest.ts';

test('a summoned figurine manifests from its moment; a late page and one put by hand see it whole', () => {
  const since = 50_000;
  assert.equal(manifestRuns({ since }, since - 300), true);
  assert.equal(manifestRuns({ since }, since + MANIFEST_MS - 1), true);
  assert.equal(manifestRuns({ since }, since + MANIFEST_MS), false);
  assert.equal(manifestRuns(undefined, since), false);
  const before = manifestAt(since, since - 10);
  assert.equal(before.opacity, 0);
  assert.equal(before.chrome, false);
  assert.deepEqual(manifestAt(since, since + MANIFEST_MS), { opacity: 1, across: 1, up: 1, rise: 0, pull: 0, tint: 0, chrome: true });
});

test('it rises out of the floor, shoots past its height and settles, its colour fading and its chrome coming last', () => {
  const at = (f: number) => manifestAt(0, f * MANIFEST_MS);
  assert.ok(at(0.05).rise < -0.2 && at(0.05).up < 0.6, 'a low clot under the floor first');
  const peak = Math.max(...Array.from({ length: 99 }, (_, i) => at((i + 1) / 100).up));
  assert.ok(peak > 1.05 && peak < 1.3, `overshoot ${peak}`);
  assert.ok(at(0.2).tint > at(0.8).tint);
  assert.equal(at(0.5).opacity, 1);
  assert.equal(at(0.4).chrome, false);
  assert.equal(at(0.7).chrome, true);
  assert.ok(Math.abs(at(0.99).up - 1) < 0.02 && Math.abs(at(0.99).across - 1) < 0.02);
});

test('the return goes into the caller, or up where it stood without one, and fades out by the end', () => {
  assert.equal(returnAt(0, true).opacity, 1);
  assert.equal(returnAt(0, true).pull, 0);
  assert.ok(returnAt(0.5, true).pull > 0 && returnAt(0.5, true).pull < 0.5, 'slow off the mark, fast at the end');
  assert.equal(returnAt(1, true).pull, 1);
  assert.equal(returnAt(1, true).opacity, 0);
  assert.equal(returnAt(0.6, false).pull, 0);
  assert.ok(returnAt(0.6, false).rise > 0.1);
  assert.ok(returnAt(0.3, true).tint > 0.9);
  assert.equal(returnAt(0.1, true).chrome, false);
});
