import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AbilityChoice } from '../model.ts';
import { choiceMax } from './does.ts';

const ce: AbilityChoice = { kind: 'energy', counter: 'ce', min: 1, max: 'ce' };
// Str Dex Con Int Wis Cha
const stats = (wis: number, cha: number) => [10, 10, 10, 10, wis, cha];

test('a choice of the stat of cursed energy reads the stat the sheet chose', () => {
  assert.equal(choiceMax(ce, { stats: stats(10, 18), ceAbility: 5 }), 4);
  assert.equal(choiceMax(ce, { stats: stats(18, 10), ceAbility: 5 }), 1, 'never under min');
});

test('with no stat chosen it reads the same stat as the sheet does: Wisdom unless Charisma is higher', () => {
  assert.equal(choiceMax(ce, { stats: stats(16, 12), ceAbility: null }), 3);
  assert.equal(choiceMax(ce, { stats: stats(12, 16), ceAbility: null }), 3);
  assert.equal(choiceMax(ce, { stats: stats(14, 14), ceAbility: null }), 2);
});

test('a number is the most, whatever the stats', () => {
  assert.equal(choiceMax({ ...ce, max: 7 }, { stats: stats(20, 20), ceAbility: null }), 7);
});
