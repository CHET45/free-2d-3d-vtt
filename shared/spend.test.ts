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

test('the name of a missing counter is read off the other sheets', () => {
  assert.equal(counterTitle('proklyataya-energiya', []), 'Проклятая энергия');
  assert.equal(counterTitle('fokus', [[], [counter('fokus', 'Фокус')]]), 'Фокус');
  assert.equal(counterTitle('rage', [[counter('fokus', 'Фокус')]]), null);
});
