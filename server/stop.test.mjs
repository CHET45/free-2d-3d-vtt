// A stop of the server: the first saves and goes, a second Ctrl+C goes at once, and the console's own copy of a Ctrl+C
// that tools/run.mjs has already passed on is the same stop.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopAction } from './server.mjs';

test('the first stop saves and goes, whether a signal or tools/run.mjs asked', () => {
  assert.equal(stopAction({ stopping: false, signal: true, askedAt: null, now: 0 }), 'close');
  assert.equal(stopAction({ stopping: false, signal: false, askedAt: null, now: 0 }), 'close');
});

test('a second Ctrl+C goes at once; a second ask of tools/run.mjs changes nothing', () => {
  assert.equal(stopAction({ stopping: true, signal: true, askedAt: null, now: 10_000 }), 'force');
  assert.equal(stopAction({ stopping: true, signal: false, askedAt: null, now: 10_000 }), 'ignore');
  assert.equal(stopAction({ stopping: true, signal: false, askedAt: 9_000, now: 10_000 }), 'ignore');
});

test('the Ctrl+C that reaches this process after tools/run.mjs passed it on is the same stop, not a second one', () => {
  assert.equal(stopAction({ stopping: true, signal: true, askedAt: 9_000, now: 10_000 }), 'ignore');
  // long after, it is the GM pressing again
  assert.equal(stopAction({ stopping: true, signal: true, askedAt: 1_000, now: 10_000 }), 'force');
});
