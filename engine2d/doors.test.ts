// The bars of an open door.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLeaves } from './doors.ts';

test('an open door is one bar turned aside, a wide one two halves, one at each post', () => {
  assert.deepEqual(openLeaves({ a: [0, 0], b: [1.5, 0] }), [{ a: [0, 0], b: [0, 1.5] }]);
  assert.deepEqual(openLeaves({ a: [0, 0], b: [3, 0] }), [{ a: [0, 0], b: [0, 1.5] }, { a: [3, 0], b: [3, 1.5] }]);
});
