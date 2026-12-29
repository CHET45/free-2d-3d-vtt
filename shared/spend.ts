// The counter of a sheet an ability spends: which one it is, and the sentence when it is missing or holds too little.
// Read by the server, which decides, and by a page before the aim. Pure.

import { CE_RESOURCE, energyCounter } from './cursed-energy.ts';
import { slugify } from './ids.ts';
import type { Counter, Id } from './model.ts';
import { t } from './i18n.ts';

/** What the files of abilities call the pool of cursed energy; '': «Созидание» of an old file. */
const ENERGY: ReadonlySet<string> = new Set(['', CE_RESOURCE, 'proklyataya-energiya', 'ce']);

const named = (id: Id, counters: readonly Counter[]): Counter[] => counters.filter((c) => slugify(c.name) === id);

/**
 * The counter an ability names: by its id, else the pool of cursed energy as the rules read it, else by its name, of two
 * alike the fuller one. A counter added on the sheet has an id of its own that nobody sees, so its name is what the owner
 * can match.
 */
export function spentCounter(id: Id | '', counters: readonly Counter[]): Counter | undefined {
  const own = counters.find((c) => c.id === id);
  if (own !== undefined) return own;
  if (ENERGY.has(id)) return energyCounter(counters) ?? undefined;
  return named(id, counters).reduce<Counter | undefined>((best, c) => (best === undefined || c.cur > best.cur ? c : best), undefined);
}

/** What to call a counter the caster lacks: as his own character sheet has it, else as the ability names it, else its id, which does as a name. No other sheet is asked: its words are its player's. */
export function counterTitle(id: Id | '', sheet: readonly Counter[], name: string = id): string {
  return ENERGY.has(id) ? t('Проклятая энергия') : (sheet.find((c) => c.id === id) ?? named(id, sheet)[0])?.name ?? name;
}

export const noCounterText = (name: string): string =>
  t`На листе нет счётчика «${name}», который тратит эта способность. Добавьте его: лист персонажа, «Правка», «Ресурсы», «+ счётчик»`;

export const tooLittleText = (counter: Counter, need: number): string =>
  t`Не хватает: «${counter.name}» ${counter.cur}, нужно ${need}. Счётчик меняют на листе персонажа, в «Ресурсах»`;
