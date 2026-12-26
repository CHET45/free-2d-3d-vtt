// The words of the numbers of abilities: the GM's choice first, the counters of the sheets while there is none.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSettings } from '../../../shared/model.ts';
import type { CharView } from '../../../shared/view.ts';
import { energyOn, ENERGY_WORDS, magicWords, saveDc, SPELL_WORDS } from './magic.ts';

const sheet = (...names: string[]) => ({ view: 'sheet', vitals: { counters: names.map((name) => ({ id: name, name, cur: 1, max: 1 })) } }) as unknown as CharView;
const card = { view: 'card' } as unknown as CharView;
const at = (energy: boolean | undefined, chars: CharView[]) => ({ campaign: () => ({ ...defaultSettings(), energy }), chars: () => chars });

test('until the GM chooses, a counter of cursed energy on any sheet decides', () => {
  assert.equal(energyOn(at(undefined, [])), false);
  assert.equal(energyOn(at(undefined, [card, sheet('Ячейки 1-го круга')])), false);
  assert.equal(energyOn(at(undefined, [card, sheet('Патроны'), sheet('Проклятая энергия')])), true);
});

test('the choice of the GM stands over the sheets, and picks the words', () => {
  assert.equal(magicWords(at(false, [sheet('Проклятая энергия')])), SPELL_WORDS);
  assert.equal(magicWords(at(true, [])), ENERGY_WORDS);
});

test('the save DC is the sheet’s: none for a card, nor while the sheet names neither a stat nor a number of its own', () => {
  const of = (ceAbility: number | null, override: number | null) => ({ view: 'sheet', ceAbility, calc: { ceDc: { value: override ?? 13, parts: [], override } } }) as unknown as CharView;
  assert.deepEqual([saveDc(undefined), saveDc(card), saveDc(of(null, null)), saveDc(of(3, null)), saveDc(of(null, 15))], [null, null, null, 13, 15]);
});
