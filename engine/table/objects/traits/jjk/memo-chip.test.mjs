import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoWhere } from './memo-chip.ts';

test('a thing nobody holds is in flight, hanging with no floor under it, or simply nobody\'s', () => {
  assert.equal(memoWhere(true, false), 'в полёте');
  assert.equal(memoWhere(true, true), 'в полёте');
  assert.equal(memoWhere(false, true), 'висит, ничьё');
  assert.equal(memoWhere(false, false), 'ничьё');
});
