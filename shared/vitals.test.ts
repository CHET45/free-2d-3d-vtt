import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joined, setCounterTo, setPoints } from './vitals.ts';

const v = (hp: number, hpTemp = 0, hpMax = 10) => ({ hp, hpMax, hpTemp });

test('a step is added to the number of this moment; a number without `was` is set as it is', () => {
  assert.deepEqual(setPoints(v(7), { hp: 9, was: { hp: 10 } }), v(6), '−1 of one who saw 10');
  assert.deepEqual(setPoints(v(7), { hp: 9 }), v(9));
  assert.deepEqual(setPoints(v(7, 3), { hpTemp: 5, was: { hpTemp: 4 } }), v(7, 4));
  assert.deepEqual(setPoints(v(7), { hp: 5, hpMax: 12 }), v(5, 0, 12));
  assert.deepEqual(setPoints(v(9), { hp: 15, was: { hp: 10 }, hpMax: 20 }), v(14, 0, 20), 'the new maximum counts at once');
});

test('a step stops at zero and at the maximum; a number already outside stays', () => {
  assert.deepEqual(setPoints(v(2), { hp: 5, was: { hp: 10 } }), v(0));
  assert.deepEqual(setPoints(v(9), { hp: 8, was: { hp: 4 } }), v(10));
  assert.deepEqual(setPoints(v(45), { hp: 8, was: { hp: 4 } }), v(45));
  assert.deepEqual(setPoints(v(-3), { hp: 3, was: { hp: 4 } }), v(-3));
  assert.deepEqual(setPoints(v(5, 1), { hpTemp: 0, was: { hpTemp: 4 } }), v(5, 0));
});

test('damage takes the temporary hit points that are there now, whichever the sender saw', () => {
  const dmg5 = { hp: 8, hpTemp: 0, was: { hp: 10, hpTemp: 3 } };
  assert.deepEqual(setPoints(v(10, 3), dmg5), v(8, 0));
  assert.deepEqual(setPoints(v(10, 0), dmg5), v(5, 0), 'spent meanwhile');
  assert.deepEqual(setPoints(v(10, 9), dmg5), v(10, 4), 'given meanwhile');
});

test('a step counts whole on the number of this moment, also what had no room on the sender’s', () => {
  assert.deepEqual(setPoints(v(20, 0, 30), { hp: 0, hpTemp: 0, was: { hp: 2, hpTemp: 0 }, over: { hp: -8 } }), v(10, 0, 30), '10 of damage to one healed meanwhile');
  assert.deepEqual(setPoints(v(2), { hp: 0, hpTemp: 0, was: { hp: 2, hpTemp: 0 }, over: { hp: -8 } }), v(0));
  assert.deepEqual(setPoints(v(1), { hp: 10, was: { hp: 9 }, over: { hp: 4 } }), v(6), '5 healed, seen one short of the maximum');
  assert.equal(setCounterTo({ name: 'ПЭ', cur: 1, max: 5 }, { op: 'set', id: 'ce', cur: 5, was: 5, over: 1 }).cur, 2, '+1 at the maximum');
});

test('a counter steps within zero and its maximum, and past nothing without one', () => {
  const c = { name: 'ПЭ', cur: 3, max: 5 as number | null };
  assert.equal(setCounterTo(c, { op: 'set', id: 'ce', cur: 4, was: 5 }).cur, 2);
  assert.equal(setCounterTo(c, { op: 'set', id: 'ce', cur: 0, was: 5 }).cur, 0);
  assert.equal(setCounterTo(c, { op: 'set', id: 'ce', cur: 5, was: 1 }).cur, 5);
  assert.equal(setCounterTo({ ...c, max: null }, { op: 'set', id: 'ce', cur: 5, was: 1 }).cur, 7);
  assert.deepEqual(setCounterTo(c, { op: 'set', id: 'ce', cur: 4, name: 'Ки' }), { name: 'Ки', cur: 4, max: 5 });
});

test('two changes of one number join into one: steps add up, a set number absorbs what was before it', () => {
  const range = [-100, 100] as const;
  assert.deepEqual(joined({ to: 9, was: 10 }, { to: 8, was: 9 }, range), { to: 8, was: 10 });
  assert.deepEqual(joined({ to: 9, was: 10 }, { to: 3, was: 4 }, range), { to: 3, was: 5 }, 'the number moved between the two');
  assert.deepEqual(joined({ to: 5 }, { to: 4, was: 5 }, range), { to: 4 });
  assert.deepEqual(joined({ to: 9, was: 10 }, { to: 5 }, range), { to: 5 });
  assert.deepEqual(joined({}, { to: 4, was: 5 }, range), { to: 4, was: 5 });
  assert.deepEqual(joined({ to: 9, was: 10 }, {}, range), { to: 9, was: 10 });
  assert.deepEqual(joined({ to: 0, was: 2, over: -8 }, { to: 0, was: 0, over: -5 }, range), { to: 0, was: 2, over: -13 });
  assert.deepEqual(joined({ to: 20, was: 18, over: 3 }, { to: 17, was: 20 }, range), { to: 17, was: 18 }, 'the healing that had no room is no shield');
});
