// The table switch of the GM's console head: a click asks the server for the other state of the switch only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flip } from './switches.ts';

const settings = (over = {}) => ({ camLock: false, lockSheets: false, ...over });

test('the chip turns «Листы закрыты» over and leaves the other switches alone', () => {
  assert.deepEqual(flip(settings(), 'lockSheets'), { lockSheets: true });
  assert.deepEqual(flip(settings({ lockSheets: true, camLock: true }), 'lockSheets'), { lockSheets: false });
  assert.deepEqual(flip(settings(), 'paused'), { paused: true });
  assert.deepEqual(flip(settings({ paused: true }), 'paused'), { paused: false });
});
