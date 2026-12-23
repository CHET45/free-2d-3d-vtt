// What pops over a figurine when its hit points change.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hpChange } from './hp-change.ts';

const hp = (cur: number, max = 30, temp = 0) => ({ hp: cur, hpMax: max, hpTemp: temp });

test('damage and healing read as a signed number', () => {
  assert.deepEqual(hpChange(hp(30), hp(18)), [{ kind: 'damage', text: '−12' }]);
  assert.deepEqual(hpChange(hp(18), hp(23)), [{ kind: 'heal', text: '+5' }]);
});

test('a hit that eats temporary hit points first is one number, the whole of it', () => {
  // 5 temporary and 7 of the hit points: a hit of 12
  assert.deepEqual(hpChange(hp(30, 30, 5), hp(23, 30, 0)), [{ kind: 'damage', text: '−12' }]);
  // all of it taken by the temporary ones
  assert.deepEqual(hpChange(hp(30, 30, 8), hp(30, 30, 3)), [{ kind: 'damage', text: '−5' }]);
});

test('temporary hit points given read as their own number', () => {
  assert.deepEqual(hpChange(hp(30), hp(30, 30, 6)), [{ kind: 'temp', text: '+6 врем.' }]);
  assert.deepEqual(hpChange(hp(20), hp(25, 30, 4)), [{ kind: 'heal', text: '+5' }, { kind: 'temp', text: '+4 врем.' }]);
});

test('nothing pops for a change of the maximum alone, for no change, or where the hit points are not known', () => {
  assert.deepEqual(hpChange(hp(20, 30), hp(20, 40)), []);
  assert.deepEqual(hpChange(hp(20), hp(20)), []);
  assert.deepEqual(hpChange(null, hp(20)), []);
  assert.deepEqual(hpChange(hp(20), null), []);
});
