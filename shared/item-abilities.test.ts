import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultLook } from './figure.ts';
import { hasAbility, knownAbilities, usesAbility } from './item-abilities.ts';
import { defaultCharacter } from './model.ts';
import type { Character, Item } from './model.ts';

const item = (id: string, ability: string | null, more: Partial<Item> = {}): Item =>
  ({ id, name: id, qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability, counter: null, by: '', ...more });
function rin(items: Item[]): Character {
  const c = defaultCharacter('rin', 'pc', 'Рин', 'Аня', defaultLook());
  return { ...c, abilities: ['fire'], records: { ...c.records, inventory: { vis: {}, items } } };
}

test('the owner knows the ability of an item he reads wherever it lies, and uses it only in hand or worn', () => {
  const bag = rin([item('wand', 'spark')]);
  assert.deepEqual(knownAbilities(bag), ['fire', 'spark']);
  assert.deepEqual([hasAbility(bag, 'fire'), hasAbility(bag, 'spark')], [true, false]);
  for (const [more, has] of [[{ where: 'hands' }, true], [{ where: 'body', worn: true }, true], [{ where: 'body' }, false], [{ where: 'bag', worn: true }, false]] as const) {
    assert.equal(hasAbility(rin([item('wand', 'spark', more)]), 'spark'), has, JSON.stringify(more));
  }
});

test('an item its owner cannot read gives him nothing, not even the name of the ability', () => {
  const c = rin([item('wand', 'spark', { where: 'hands', by: 'мио' })]);
  assert.deepEqual(knownAbilities(c), ['fire']);
  assert.equal(hasAbility(c, 'spark'), false);
  assert.equal(usesAbility(c, 'spark'), true, 'the file of the ability is still in use');
});

test('one ability by two ways is one', () => {
  assert.deepEqual(knownAbilities(rin([item('wand', 'fire'), item('ring', 'fire')])), ['fire']);
});
