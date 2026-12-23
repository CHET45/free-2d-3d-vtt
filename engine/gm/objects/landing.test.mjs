import assert from 'node:assert/strict';
import { test } from 'node:test';
import { landingOf, setLanding } from './landing.ts';

test('a scene may move where a thing lands, per table; without a rule it lands where it was aimed', () => {
  const a = {};
  const b = {};
  assert.deepEqual(landingOf(a, 'core', [1, -4, 2]), [1, -4, 2]);
  setLanding(a, (id, at) => (id === 'core' && at[1] < -0.5 ? [at[0], 0, at[2]] : at));
  assert.deepEqual(landingOf(a, 'core', [1, -4, 2]), [1, 0, 2]);
  assert.deepEqual(landingOf(a, 'crate', [1, -4, 2]), [1, -4, 2]);
  assert.deepEqual(landingOf(b, 'core', [1, -4, 2]), [1, -4, 2], 'another table keeps its own');
  setLanding(a, null);
  assert.deepEqual(landingOf(a, 'core', [1, -4, 2]), [1, -4, 2]);
});
