import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Counter } from './model.ts';
import { counterTitle, spentCounter } from './spend.ts';

const counter = (id: string, name: string): Counter => ({ id, name, cur: 1, max: null, reset: 'none', pinned: true });

test('an ability finds its counter by the id, else by the name the sheet gives it', () => {
  const focus = counter('a1', 'Фокус');
  const energy = counter('b2', 'Cursed energy');
  assert.equal(spentCounter('fokus', [focus, energy]), focus);
  assert.equal(spentCounter('fokus', [focus, counter('fokus', 'Другое')])?.name, 'Другое', 'the id goes first');
  assert.equal(spentCounter('proklyataya-energiya', [focus, energy]), energy, 'the pool of cursed energy, whatever the language');
  assert.equal(spentCounter('', [energy]), energy);
  assert.equal(spentCounter('', [focus]), undefined);
  assert.equal(spentCounter('rage', [focus, energy]), undefined);
});

test('energy is the pool the rules read, whatever another counter is called; of two of one name the fuller pays', () => {
  const pool = { ...counter('k1', 'Резерв'), resource: 'cursed-energy' };
  for (const id of ['proklyataya-energiya', 'cursed-energy', 'ce', '']) assert.equal(spentCounter(id, [counter('k2', 'Проклятая энергия'), pool]), pool, id);
  const full = { ...counter('b', 'rage'), cur: 3 };
  assert.equal(spentCounter('rage', [{ ...counter('a', 'Rage!'), cur: 0 }, full]), full);
});

test('a missing counter is called as the own sheet has it, else by its id', () => {
  assert.equal(counterTitle('proklyataya-energiya', []), 'Проклятая энергия');
  assert.equal(counterTitle('fokus', [counter('a1', 'Фокус')]), 'Фокус');
  assert.equal(counterTitle('rage', [counter('fokus', 'Фокус')]), 'rage');
  assert.equal(counterTitle('zaryady', [], 'Заряды'), 'Заряды', 'the ability names it');
});
