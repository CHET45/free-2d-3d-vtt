import assert from 'node:assert/strict';
import { test } from 'node:test';
import { opensUp } from './lasting-rows.ts';

test('the details of a chip in the lower half open above it, clear of the bottom panel', () => {
  assert.equal(opensUp(621, 768), true);
  assert.equal(opensUp(200, 768), false);
  assert.equal(opensUp(NaN, 768), false, 'a row not placed yet opens below');
  assert.equal(opensUp(500, 0), false, 'an unmeasured layer opens below');
});
