// The counter of a sheet an ability spends: which one it is, and the sentence when it is missing or holds too little.
// Read by the server, which decides, and by a page before the aim. Pure.

import { CE_RESOURCE, energyCounter } from './cursed-energy.ts';
import { slugify } from './ids.ts';
import type { Counter, Id } from './model.ts';
import { t } from './i18n.ts';

/** What the files of abilities call the pool of cursed energy; '': «Созидание» of an old file. */
const ENERGY: ReadonlySet<string> = new Set(['', CE_RESOURCE, 'proklyataya-energiya', 'ce']);

/**
 * The counter an ability names: by its id, else by its name. A counter added on the sheet has an id of its own that
 * nobody sees, so its name is what the owner can match.
 */
export function spentCounter(id: Id | '', counters: readonly Counter[]): Counter | undefined {
  const own = counters.find((c) => c.id === id) ?? (id === '' ? undefined : counters.find((c) => slugify(c.name) === id));
  return own ?? (ENERGY.has(id) ? energyCounter(counters) ?? undefined : undefined);
}

/** The name of a counter a sheet lacks, as the other sheets have it; null when none does. */
export function counterTitle(id: Id | '', sheets: Iterable<readonly Counter[]>): string | null {
  if (ENERGY.has(id)) return t('Проклятая энергия');
  for (const counters of sheets) {
    const c = counters.find((x) => x.id === id);
    if (c) return c.name;
  }
  return null;
}

export const noCounterText = (name: string): string =>
  t`На листе нет счётчика «${name}», который тратит эта способность. Добавьте его: лист персонажа, «Правка», «Ресурсы», «+ счётчик»`;

export const tooLittleText = (counter: Counter, need: number): string =>
  t`Не хватает: «${counter.name}» ${counter.cur}, нужно ${need}. Счётчик меняют на листе персонажа, в «Ресурсах»`;
