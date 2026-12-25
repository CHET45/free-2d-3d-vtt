import { nameKey } from './ids.ts';
import type { Character, Counter } from './model.ts';
import { modifier, profBonus } from './sheet-calc.ts';

/** The resource id of the counter of cursed energy: the pool «Созидание» spends and the column «ПЭ» of «Партия» shows. */
export const CE_RESOURCE = 'cursed-energy';

const namedEnergy = (c: Counter): boolean => {
  const k = nameKey(c.name);
  return k.includes('проклятая энергия') || k === 'пэ' || k.startsWith('пэ ') || k.includes('cursed energy') || k === 'ce'; // lang: as is
};

/**
 * The counter of cursed energy: the one with its resource id, else a counter for no other resource named «Проклятая
 * энергия» or «ПЭ» («Cursed energy», «CE») (a sheet written before the id); null when the sheet has none.
 */
export function energyCounter(counters: readonly Counter[]): Counter | null {
  return counters.find((c) => c.resource === CE_RESOURCE) ?? counters.find((c) => c.resource === undefined && namedEnergy(c)) ?? null;
}

/**
 * The counters with the resource id stamped on the counter energyCounter finds by its name, so that renaming it later
 * keeps the pool; the same list when there is nothing to stamp. The server runs it on every sheet it reads or writes and
 * before the counter ops of a request: the file gets the id the next time the sheet is written, no GM step needed.
 */
export function stampEnergy(counters: Counter[]): Counter[] {
  const energy = energyCounter(counters);
  if (energy === null || energy.resource !== undefined) return counters;
  return counters.map((c) => (c === energy ? { ...c, resource: CE_RESOURCE } : c));
}

/** The character with its counter of cursed energy stamped (stampEnergy); the same object when nothing changes. */
export function withEnergyResource<T extends Character>(c: T): T {
  const counters = stampEnergy(c.vitals.counters);
  return counters === c.vitals.counters ? c : { ...c, vitals: { ...c.vitals, counters } };
}

/** The stat of cursed energy: the one the sheet chose, else the stronger of Wisdom and Charisma, Wisdom on a tie. */
export function ceStat(c: { ceAbility: number | null; stats: readonly number[] }): number {
  return c.ceAbility ?? ((c.stats[4] ?? 10) >= (c.stats[5] ?? 10) ? 4 : 5);
}

const CLASSES = new Set(['стратег', 'strategist', 'специалист поддержки', 'support specialist', 'разведчик', 'scout', 'воин', 'warrior', 'джаггернаут', 'juggernaut']); // lang: as is

/** The campaign's CE pool. Strategists get twice their level; support adds proficiency.
 * The campaign keeps level + modifier for its juggernaut, as for scouts and warriors.
 * Current energy is never replenished by a level/stat edit. No CE counter means no pool to derive.
 */
export function withCursedEnergy<T extends Character>(c: T): T {
  const energy = energyCounter(c.vitals.counters);
  if (energy === null) return c;
  const ceAbility = ceStat(c);
  const kind = c.class.trim().toLowerCase();
  // A custom creature or a classless sheet has no class formula: keep the GM's explicit pools.
  if (!CLASSES.has(kind)) return c;
  const level = Math.max(1, c.level);
  const base = kind === 'стратег' || kind === 'strategist' ? 2 * level : level; // lang: as is
  const proficiency = kind === 'специалист поддержки' || kind === 'support specialist' ? profBonus(level) : 0; // lang: as is
  const max = Math.max(0, base + modifier(c.stats[ceAbility] ?? 10) + proficiency);
  let changed = ceAbility !== c.ceAbility;
  const counters = c.vitals.counters.map((x) => {
    if (x.id !== energy.id) return x;
    const cur = Math.min(x.cur, max);
    if (x.max === max && x.cur === cur) return x;
    changed = true;
    return { ...x, max, cur };
  });
  return changed ? { ...c, ceAbility, vitals: { ...c.vitals, counters } } : c;
}
