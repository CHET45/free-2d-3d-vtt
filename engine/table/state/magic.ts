// How this table calls the numbers of abilities. The rules have one stat, one save DC and one attack bonus for them; a
// campaign with the addition «Проклятая энергия» reads them as the numbers of cursed energy, any other as those of
// spells. Only words differ, never a number. Pure: no DOM.

import { energyCounter } from '../../../shared/cursed-energy.ts';
import type { HelpKey } from '../../../shared/help.ts';
import type { TableStore } from './store.ts';

export interface MagicWords {
  /** The field of the sheet that picks the stat. */
  stat: string;
  dc: string;
  attack: string;
  /** The glyph of the attack on the bottom panel. */
  glyph: string;
  /** The attack inside a sentence. */
  attackIn: string;
  /** What the counter list suggests when it is empty. */
  counter: string;
  /** The tips of the fields whose text names these numbers. */
  tips: { basics: HelpKey; level: HelpKey; stat: HelpKey; dc: HelpKey; attack: HelpKey; prof: HelpKey };
}

export const ENERGY_WORDS: MagicWords = {
  stat: 'Характеристика ПЭ', dc: 'Сл техник', attack: 'Атака ПЭ', glyph: 'АтПЭ', attackIn: 'атака техник', counter: 'Проклятая энергия',
  tips: { basics: 'sheet.basics', level: 'sheet.level', stat: 'sheet.ceStat', dc: 'sheet.ceDc', attack: 'sheet.ceAttack', prof: 'sheet.prof' },
};

export const SPELL_WORDS: MagicWords = {
  stat: 'Характеристика заклинаний', dc: 'Сл заклинаний', attack: 'Атака заклинанием', glyph: 'АтЗк', attackIn: 'атака заклинанием', counter: 'Ячейки 1-го круга',
  tips: { basics: 'spell.basics', level: 'spell.level', stat: 'spell.stat', dc: 'spell.dc', attack: 'spell.attack', prof: 'spell.prof' },
};

/**
 * Whether this table plays with cursed energy: as the GM set it; while nobody has, when a sheet this page reads carries
 * its counter, so a campaign from before the switch keeps its words.
 */
export function energyOn(store: Pick<TableStore, 'campaign' | 'chars'>): boolean {
  return store.campaign().energy ?? store.chars().some((c) => c.view !== 'card' && energyCounter(c.vitals.counters) !== null);
}

export const magicWords = (store: Pick<TableStore, 'campaign' | 'chars'>): MagicWords => (energyOn(store) ? ENERGY_WORDS : SPELL_WORDS);
