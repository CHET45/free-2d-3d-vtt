// engine/settings/hints.ts
// The hints of a fight on this screen: the ring of how far a figurine can still go, the numbers of
// hit points that pop over a figurine, and the cover of each target while aiming. Each is a switch of the panel
// «Настройки», on by default and kept in this browser. They only show: nothing on the table depends on them.

import { t } from '../../shared/i18n.ts';

export type HintId = 'speed' | 'hp' | 'cover';
export type Hints = Record<HintId, boolean>;

export const HINT_IDS: readonly HintId[] = ['speed', 'hp', 'cover'];
export const HINT_LABELS: Readonly<Record<HintId, string>> = {
  speed: t('Круг скорости'),
  hp: t('Числа хитов над фигурками'),
  cover: t('Укрытие при прицеливании'),
};
export const HINT_TIPS: Readonly<Record<HintId, string>> = {
  speed: t('У выбранной фигурки на полу видно, докуда хватит скорости в этом раунде; при перетаскивании — сколько осталось. Ходить дальше не мешает.'),
  hp: t('Когда хиты фигурки меняются, над ней всплывает «−12» или «+5» — только тем, кто и так видит её хиты.'),
  cover: t('При прицеливании над каждой целью видно, закрыта ли она стенами: половинное, на три четверти или полное укрытие. Только подсказка.'),
};
const KEY = 'dnd3d-hints';

const listeners = new Set<(h: Hints) => void>();
/** What was set in this visit wins over the storage (which a private window may refuse). */
let memo: Hints | null = null;

function storage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** The switches kept in this browser: every one on unless it was turned off; what does not read counts as on. */
export function readHints(raw: string | null): Hints {
  const out: Hints = { speed: true, hp: true, cover: true };
  if (raw === null) return out;
  let kept: unknown = null;
  try {
    kept = JSON.parse(raw);
  } catch {
    return out;
  }
  if (typeof kept !== 'object' || kept === null) return out;
  for (const id of HINT_IDS) if ((kept as Record<string, unknown>)[id] === false) out[id] = false;
  return out;
}

/** The switches in force on this page. */
export function hintsNow(): Hints {
  if (memo) return { ...memo };
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(KEY) ?? null;
  } catch {
    raw = null;
  }
  return readHints(raw);
}

/** Turns one hint on or off, keeps it, and tells every listener at once. */
export function setHint(id: HintId, on: boolean): void {
  const next = { ...hintsNow(), [id]: on };
  memo = next;
  try {
    storage()?.setItem(KEY, JSON.stringify(next));
  } catch {
    // a private window: this visit still follows it
  }
  for (const fn of [...listeners]) fn({ ...next });
}

/** Called with the switches on every change; returns the removal. */
export function onHints(fn: (h: Hints) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** For tests: forget what this visit set. */
export function resetHints(): void {
  memo = null;
}
