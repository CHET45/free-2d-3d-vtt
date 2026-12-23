import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Counter } from './model.ts';
import { applyRest, deathSavesShown, restPlan, settleDeathSaves } from './rest.ts';

const counter = (id: string, cur: number, max: number | null, reset: Counter['reset']): Counter => ({ id, name: id.toUpperCase(), cur, max, reset, pinned: true });

const COUNTERS = [
  counter('ce', 1, 5, 'long'),
  counter('limit', 3, 5, 'short'),
  counter('ammo', 12, 15, 'none'),
  counter('dice', 2, 2, 'long'),
  counter('marks', 4, null, 'short'),
];

test('a short rest returns the counters marked short; a long rest those marked long and short; full ones and ones without a maximum are not listed', () => {
  assert.deepEqual(restPlan(COUNTERS, 'short'), [{ id: 'limit', name: 'LIMIT', from: 3, to: 5 }]);
  assert.deepEqual(restPlan(COUNTERS, 'long'), [{ id: 'ce', name: 'CE', from: 1, to: 5 }, { id: 'limit', name: 'LIMIT', from: 3, to: 5 }]);
});

test('applyRest sets exactly the listed counters to their maximum and leaves the rest as they were', () => {
  const after = applyRest(COUNTERS, 'long');
  assert.deepEqual(after.map((c) => c.cur), [5, 5, 12, 2, 4]);
  assert.deepEqual(applyRest(COUNTERS, 'short').map((c) => c.cur), [1, 5, 12, 2, 4]);
  assert.equal(COUNTERS[0].cur, 1, 'the given list is never written to');
  const full = applyRest(after, 'long');
  assert.equal(full, after, 'nothing to return: the same list');
});

test('death saves show at 0 hit points and below only', () => {
  assert.deepEqual([1, 0, -3].map(deathSavesShown), [false, true, true]);
});

test('above 0 hit points the death saves are clear: a heal wipes them, and marks set while standing are not kept', () => {
  const down = { vitals: { hp: 0, hpMax: 7, hpTemp: 0, counters: [] }, deathSaves: { ok: 1, fail: 2 } };
  assert.equal(settleDeathSaves(down), down);
  const healed = { ...down, vitals: { ...down.vitals, hp: 1 } };
  assert.deepEqual(settleDeathSaves(healed).deathSaves, { ok: 0, fail: 0 });
  const clear = { ...healed, deathSaves: { ok: 0, fail: 0 } };
  assert.equal(settleDeathSaves(clear), clear);
});
