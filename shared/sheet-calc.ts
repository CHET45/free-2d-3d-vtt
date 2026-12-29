// The arithmetic of the sheet of version 2 (spec «Лист», «Бонус»): modifiers, the proficiency bonus, saves, skills,
// initiative, passive Perception, the DC and the attack of cursed energy, attack hits and Защита. Pure. The server computes
// it from the whole character and sends it in each viewer's view (shared/view.ts); a page shows what it was sent.
// Not computed here: the hit point maximum, damage, an outcome against another's number; the CE pool is derived by
// cursed-energy.ts at the world's character boundary. Nothing
// changes by time, turn, roll or another's action. Defense is 10 + the Dexterity modifier + bonuses (campaign rule).

import type { Attack, Bonus, BonusTarget, Character, Feature, Item } from './model.ts';
import { LIMITS } from './limits.ts';
import { SKILLS } from './sheet.ts';
import { t } from './i18n.ts';

/** One addend of a number. `base`: a constant of the formula, shown without a sign; `note`: an item's «надет» or «в руках». */
export interface CalcPart { label: string; n: number; base?: true; note?: string }
/** A computed number: the value shown (the override when set), the addends of the calculation, the override. */
export interface CalcNum { value: number; parts: CalcPart[]; override: number | null }

export interface SheetCalc {
  /** The modifier of each of the six stats. */
  mods: number[];
  prof: CalcNum;
  /** Six, by stat. */
  saves: CalcNum[];
  /** The 18 skills of SKILLS, in its order. */
  skills: Record<string, CalcNum>;
  /** The player's own skills, by id. */
  custom: Record<string, CalcNum>;
  initiative: CalcNum;
  passive: CalcNum;
  ceDc: CalcNum;
  ceAttack: CalcNum;
  defense: CalcNum;
  /** Each attack of the table, by id. */
  hits: Record<string, CalcNum>;
}

/** What a sheet's numbers are computed from. */
export type CalcInput = Pick<
  Character,
  'stats' | 'level' | 'saves' | 'skills' | 'customSkills' | 'overrides' | 'ceAbility' | 'attacks' | 'features' | 'records'
>;

/** Where a bonus comes from; the viewer either reads it or gets it as a hidden addend. */
export type CalcSource = { kind: 'feature'; feature: Feature } | { kind: 'item'; item: Item };

/** The stats by index, as the parts name them. The formulas assume the six stats of D&D in this order. */
export const STAT_NAMES: readonly string[] = [t('Сила'), t('Ловкость'), t('Телосложение'), t('Интеллект'), t('Мудрость'), t('Харизма')];
/** The label of a bonus whose item or feature the viewer may not read: its value only, no other text. */
export const HIDDEN_ITEM = t('скрытый предмет');
export const HIDDEN_FEATURE = t('скрытая особенность');
const PROF = t('Бонус мастерства');
const DEX = 1;

/**
 * An addend in the language of this page. The numbers come from the server, which names the stats, the base and the level in
 * Russian; an item keeps the name people gave it (it has a `note`).
 */
export function partLabel(p: CalcPart): string {
  if (p.note !== undefined) return p.label;
  const level = /^Уровень (\d+)$/.exec(p.label); // lang: as is
  if (level) return t`Уровень ${level[1]}`;
  return p.label.endsWith(' ×2') ? `${t(p.label.slice(0, -3))} ×2` : t(p.label);
}

export const modifier = (score: number): number => Math.floor((score - 10) / 2);
/** 2 at levels 1–4, then one more every four levels. */
export const profBonus = (level: number): number => 2 + Math.floor((Math.max(1, level) - 1) / 4);
/** A bonus's value: its number, plus the modifier of its stat when it names one. */
export const bonusValue = (b: Bonus, stats: readonly number[]): number => b.n + (b.stat === null ? 0 : modifier(stats[b.stat] ?? 10));

/**
 * An item's bonuses count while it is in hand, or worn while the character carries it (spec «Бонус предмета действует,
 * пока предмет надет или в руках»): «надето» does not clear itself when the item moves, so a worn item put in the bag or
 * left at home or kept in a technique's stash gives nothing until it is back on the character. «Своё» ('own') counts as carried.
 */
export const itemActive = (i: Pick<Item, 'worn' | 'where'>): boolean => i.where === 'hands' || (i.worn && i.where !== 'bag' && i.where !== 'home' && i.where !== 'stash');

function num(parts: CalcPart[], override: number | undefined): CalcNum {
  const sum = parts.reduce((s, p) => s + p.n, 0);
  const o = override === undefined ? null : override;
  return { value: o ?? sum, parts, override: o };
}

/** The part of a stat's modifier in a number: «Ловкость +2». */
const statPartOf = (stats: readonly number[], i: number): CalcPart => ({ label: STAT_NAMES[i] ?? `#${i + 1}`, n: modifier(stats[i] ?? 10) });

/**
 * The addends of Защита before bonuses and any manual replacement (campaign rule: 10 + the Dexterity modifier). The one
 * place of that rule: sheetCalc starts Защита from it, and the migration of version 1 (shared/migrate.ts) compares an old
 * number with it.
 */
export function defenseBase(stats: readonly number[]): CalcPart[] {
  return [{ label: t('База'), n: 10, base: true }, statPartOf(stats, DEX)];
}

/** Защита of a sheet without bonuses or a manual replacement: the sum of defenseBase. */
export const baseDefense = (stats: readonly number[]): number => defenseBase(stats).reduce((s, p) => s + p.n, 0);

/** The save DC of a sheet's abilities; null where the sheet names none: no stat of theirs chosen and no number set by hand. */
export const namedDc = (ceAbility: number | null | undefined, dc: CalcNum): number | null =>
  ((ceAbility ?? null) === null && dc.override === null ? null : dc.value);

/**
 * Every number of a sheet. `reads` says whether the viewer may read the feature or item a bonus comes from; one it may not
 * read becomes «скрытая особенность» / «скрытый предмет» with its value. The server calls it with what each level reads.
 */
export function sheetCalc(c: CalcInput, reads: (s: CalcSource) => boolean): SheetCalc {
  const stats = c.stats;
  const overrides = c.overrides;
  const mods = stats.map(modifier);
  const mod = (i: number): number => mods[i] ?? 0;
  const statPart = (i: number): CalcPart => ({ label: STAT_NAMES[i] ?? `#${i + 1}`, n: mod(i) });

  // every bonus that counts now, with the label this viewer may see
  const sources: Array<{ bonus: Bonus; part: (n: number) => CalcPart }> = [];
  for (const feature of c.features) {
    const label = reads({ kind: 'feature', feature }) ? feature.name : HIDDEN_FEATURE;
    for (const bonus of feature.bonuses) sources.push({ bonus, part: (n) => ({ label, n }) });
  }
  for (const item of c.records.inventory.items) {
    if (!itemActive(item)) continue;
    const shown = reads({ kind: 'item', item });
    const note = item.worn ? t('надет') : t('в руках');
    for (const bonus of item.bonuses) {
      sources.push({ bonus, part: (n) => (shown ? { label: item.name, n, note } : { label: HIDDEN_ITEM, n }) });
    }
  }
  const bonuses = (to: BonusTarget, ref: string | null = null): CalcPart[] =>
    sources
      .filter((s) => s.bonus.to === to && (s.bonus.ref === null || s.bonus.ref === ref))
      .map((s) => s.part(bonusValue(s.bonus, stats)));

  const profBase = profBonus(c.level);
  const prof = num([{ label: t`Уровень ${c.level}`, n: profBase }], overrides.prof);
  const p = prof.value;
  const profPart = (level: number): CalcPart[] => (level === 0 ? [] : [{ label: level === 2 ? `${PROF} ×2` : PROF, n: p * level }]);

  const saves = [0, 1, 2, 3, 4, 5].map((i) => num([statPart(i), ...profPart(c.saves[i] ?? 0), ...bonuses('save', String(i))], overrides[`save.${i}`]));
  const skills: Record<string, CalcNum> = {};
  for (const s of SKILLS) {
    skills[s.id] = num([statPart(s.stat), ...profPart(c.skills[s.id] ?? 0), ...bonuses('skill', s.id)], overrides[`skill.${s.id}`]);
  }
  const custom: Record<string, CalcNum> = {};
  for (const s of c.customSkills) {
    custom[s.id] = num([statPart(s.stat), ...profPart(s.prof), ...bonuses('skill', `custom.${s.id}`)], overrides[`custom.${s.id}`]);
  }

  const initiative = num([statPart(DEX), ...bonuses('initiative')], overrides.initiative);
  const passive = num([{ label: t('База'), n: 10, base: true }, { label: t('Восприятие'), n: skills.perception.value }, ...bonuses('passive')], overrides.passive);
  // without a chosen stat of cursed energy the numbers carry no modifier
  const ce = c.ceAbility === null ? [] : [statPart(c.ceAbility)];
  const ceDc = num([{ label: t('База'), n: 8, base: true }, { label: PROF, n: p }, ...ce, ...bonuses('ceDc')], overrides.ceDc);
  const ceAttack = num([{ label: PROF, n: p }, ...ce, ...bonuses('ceAttack')], overrides.ceAttack);
  const defense = num([...defenseBase(stats), ...bonuses('defense')], overrides.defense);

  const hits: Record<string, CalcNum> = {};
  for (const a of c.attacks) hits[a.id] = num(hitParts(a, stats, p, bonuses('hit', a.id)), overrides[`hit.${a.id}`]);
  // the attack of an item by the same sum, for whoever reads the item
  for (const item of c.records.inventory.items) {
    if (item.attack && reads({ kind: 'item', item })) hits[`item.${item.id}`] = num(hitParts(item.attack, stats, p, bonuses('hit', `item.${item.id}`)), undefined);
  }

  return { mods, prof, saves, skills, custom, initiative, passive, ceDc, ceAttack, defense, hits };
}

/**
 * The addends of an attack's hit: the modifier of its stat, the proficiency bonus when proficient, its own addition, its
 * own bonuses aimed at the hit, then `extra` (the bonuses of features and items aimed at it). For item attacks.
 */
export function hitParts(a: Pick<Attack, 'name' | 'stat' | 'prof' | 'hit'> & { bonuses?: Bonus[] }, stats: readonly number[], prof: number, extra: CalcPart[] = []): CalcPart[] {
  const parts: CalcPart[] = [];
  if (a.stat !== null) parts.push({ label: STAT_NAMES[a.stat] ?? `#${a.stat + 1}`, n: modifier(stats[a.stat] ?? 10) });
  if (a.prof) parts.push({ label: PROF, n: prof });
  if (a.hit !== 0) parts.push({ label: t('Прибавка'), n: a.hit });
  for (const b of a.bonuses ?? []) if (b.to === 'hit') parts.push({ label: a.name, n: bonusValue(b, stats) });
  return [...parts, ...extra];
}

/** The final Защита of a whole character, every source read: what `defense` of the file holds (spec «Файл персонажа»). */
export function finalDefense(c: CalcInput): number {
  return sheetCalc(c, () => true).defense.value;
}

/**
 * The character with `defense` made the final Защита, held to LIMITS.defense so that the file reads back (a sum past it
 * is stored at the bound; the views keep the true number). The one rule of that member, applied by the world at its
 * boundary (server/world.ts): to every character it stores (putChar) and every file it reads (finalOnRead: the load and
 * each outside edit), so a copy, an outside edit or a change of the sheet never leaves it stale. The shared reader does not
 * apply it: the migration reads a version 1 file with it to report the old numbers as they were. No code reads `defense`
 * as an input of a number.
 */
export function withFinalDefense<T extends CalcInput & { defense: number }>(c: T): T {
  const defense = Math.min(LIMITS.defense[1], Math.max(LIMITS.defense[0], finalDefense(c)));
  return defense === c.defense ? c : { ...c, defense };
}
