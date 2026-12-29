// How this table calls the numbers of abilities. The rules have one stat, one save DC and one attack bonus for them; a
// campaign with the addition «Проклятая энергия» reads them as the numbers of cursed energy, any other as those of
// spells. Only words differ, never a number. Pure: no DOM.

import { energyCounter } from '../../../shared/cursed-energy.ts';
import type { HelpKey } from '../../../shared/help.ts';
import { namedDc } from '../../../shared/sheet-calc.ts';
import type { CharView } from '../../../shared/view.ts';
import type { TableStore } from './store.ts';
import { t } from '../../../shared/i18n.ts';
import { shownStatLabels } from '../../../shared/stat-labels.ts';

export interface MagicWords {
  /** They are the words of cursed energy. */
  energy: boolean;
  /** The field of the sheet that picks the stat. */
  stat: string;
  dc: string;
  attack: string;
  /** The heading of the sheet over the abilities, and who gives them out. */
  list: string;
  given: string;
  /** The glyph of the attack on the bottom panel. */
  glyph: string;
  /** The attack inside a sentence. */
  attackIn: string;
  /** What the counter list suggests when it is empty. */
  counter: string;
  /** The tips of the fields whose text names these numbers. */
  tips: { basics: HelpKey; level: HelpKey; stat: HelpKey; dc: HelpKey; attack: HelpKey; prof: HelpKey; list: HelpKey };
}

export const ENERGY_WORDS: MagicWords = {
  energy: true,
  stat: t('Характеристика ПЭ'), dc: t('Сл техник'), attack: t('Атака ПЭ'), glyph: t('АтПЭ'), attackIn: t('атака техник'), counter: t('Проклятая энергия'),
  list: t('Техники'), given: t('Техники назначает ведущий.'),
  tips: { basics: 'sheet.basics', level: 'sheet.level', stat: 'sheet.ceStat', dc: 'sheet.ceDc', attack: 'sheet.ceAttack', prof: 'sheet.prof', list: 'sheet.techniques' },
};

export const SPELL_WORDS: MagicWords = {
  energy: false,
  stat: t('Характеристика заклинаний'), dc: t('Сл заклинаний'), attack: t('Атака заклинанием'), glyph: t('АтЗк'), attackIn: t('атака заклинанием'), counter: t('Ячейки 1-го круга'),
  list: t('Способности'), given: t('Способности назначает ведущий.'),
  tips: { basics: 'spell.basics', level: 'spell.level', stat: 'spell.stat', dc: 'spell.dc', attack: 'spell.attack', prof: 'spell.prof', list: 'spell.list' },
};

/**
 * Whether this table plays with cursed energy: as the GM set it; while nobody has, when a sheet this page reads carries
 * its counter, so a campaign from before the switch keeps its words.
 */
export function energyOn(store: Pick<TableStore, 'campaign' | 'chars'>): boolean {
  return store.campaign().energy ?? store.chars().some((c) => c.view !== 'card' && energyCounter(c.vitals.counters) !== null);
}

export const magicWords = (store: Pick<TableStore, 'campaign' | 'chars'>): MagicWords => (energyOn(store) ? ENERGY_WORDS : SPELL_WORDS);

/** The save DC of a sheet's abilities (`namedDc`); null for a sheet this page has no numbers of. */
export function saveDc(c: CharView | undefined): number | null {
  if (!c || c.view === 'card' || !c.calc) return null;
  return namedDc(c.ceAbility, c.calc.ceDc);
}

/** The short names of the six abilities: the campaign's own as the GM typed them, the ones every campaign starts with in this page's language. */
export const statLabelsOf = (store: Pick<TableStore, 'campaign'>): string[] => shownStatLabels(store.campaign().statLabels, store.campaign().statLabelsOwn === true);
