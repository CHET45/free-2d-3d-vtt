// The fight by rounds as pure steps: one counter, next and back, the rounds between two states, and
// the counter read from a file of the old fight by turns.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from './limits.ts';
import { roundsLabel, roundsLeft, roundsSpan, startRound } from './lasting.ts';
import { backRound, FIRST_ROUND, nextRound, readRound, roundOf, roundsPassed } from './turn.ts';

test('a table without a counter is in the first round; next moves it on, back takes it back, never below the first', () => {
  assert.equal(roundOf(null), FIRST_ROUND);
  assert.deepEqual(nextRound(null), { round: 2 });
  assert.deepEqual(nextRound({ round: 4 }), { round: 5 });
  assert.equal(backRound(null), null);
  assert.equal(backRound({ round: 1 }), null);
  assert.deepEqual(backRound({ round: 3 }), { round: 2 });
  const top = { round: LIMITS.rounds[1] };
  assert.equal(nextRound(top), top, 'the same object at the top');
});

test('rounds passed between two states, negative when the table went back', () => {
  assert.equal(roundsPassed(null, { round: 3 }), 2);
  assert.equal(roundsPassed({ round: 3 }, { round: 2 }), -1);
  assert.equal(roundsPassed({ round: 2 }, { round: 2 }), 0);
});

test('a stored counter, or a file of the old fight by turns, reads as its round; anything else as nothing', () => {
  assert.deepEqual(readRound({ round: 5 }), { round: 5 });
  assert.deepEqual(readRound({ round: 0, seq: 0, active: null, order: [], undo: [] }), { round: 1 }, 'initiative was collected: round 1');
  assert.deepEqual(readRound({ round: 3, seq: 9, active: 'e1', order: [{ id: 'e1', tokens: ['t'], env: null, init: 2 }], undo: [] }), { round: 3 });
  assert.deepEqual(readRound({ round: 1e9 }), { round: LIMITS.rounds[1] });
  assert.equal(readRound(null), null);
  assert.equal(readRound({ round: 'x' }), null);
});

test('a duration reads the same on every chip: the round of it, of how many, or ∞; what is left; the round it began in', () => {
  assert.equal(roundsLabel({ left: 2, of: 2 }), '1/2');
  assert.equal(roundsLabel({ left: 1, of: 2 }), '2/2');
  assert.equal(roundsLabel({ left: 2, of: 3 }), '2/3');
  assert.equal(roundsLabel(null), '∞');
  assert.deepEqual(roundsSpan({ left: 5, of: 3 }), { at: 1, of: 3 }, 'a left past its total reads as the first round');
  assert.equal(roundsLeft({ left: 2, of: 3 }), 'ещё 2 р.');
  assert.equal(roundsLeft({ left: 1, of: 3 }), 'последний раунд');
  assert.equal(roundsLeft(null), 'пока не снимут');
  assert.equal(startRound(7, { left: 1, of: 3 }), 5);
  assert.equal(startRound(1, { left: 1, of: 3 }), 1);
  assert.equal(startRound(4, null), null);
});
