// Whether an ability hurts or heals, for the words of the button at its line in the GM's journal («Урон целям», «Лечение
// целям»). The tick «это лечение» of the card is the answer; without it its dice speak first, then the words of its author.
// Neither, or both, is no answer,
// and the button says «Урон или лечение».

import type { Ability } from '../shared/model.ts';

// a whole word: not «уронить», not "undamaged" (\b knows no Cyrillic)
const HURTS = /(?<!\p{L})(?:урон(?:а|у|ом|е)?|damag(?:es?|ed|ing))(?!\p{L})/iu; // lang: as is, the words of both languages
const HEALS = /лечит|лечащ|лечен|исцел|возвраща\S*(?: \S+){0,3} хит|восстан\S*(?: \S+){0,3} хит|\bheal|\bcure\b|regain\S*(?: \S+){0,4} hit points|restor\S*(?: \S+){0,4} hit points/iu; // lang: as is, the words of both languages

export function dealsOf(ab: Pick<Ability, 'name' | 'description' | 'roll'>): 'dmg' | 'heal' | null {
  if (ab.roll?.heals) return 'heal';
  const heals = HEALS.test(ab.name);
  if (ab.roll?.damage !== undefined || ab.roll?.hit !== undefined || ab.roll?.attack !== undefined || ab.roll?.save !== undefined) return heals ? null : 'dmg';
  const text = ab.description ?? '';
  if (HURTS.test(ab.name) || HURTS.test(text)) return heals || HEALS.test(text) ? null : 'dmg';
  return heals || HEALS.test(text) ? 'heal' : null;
}
