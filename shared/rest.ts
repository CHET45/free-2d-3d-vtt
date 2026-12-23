// Rests and death saves of the sheet (spec «Лист», «Ресурсы»): «Короткий отдых» and «Длинный отдых» list the counters they
// return and return them after confirmation, hit points untouched; death saves exist at 0 hit points and below only.
// Pure: the server applies them (the sheet op `rest`, char:patch), a page previews and applies them optimistically.

import type { Counter, DeathSaves, Vitals } from './model.ts';

export type RestKind = 'short' | 'long';

/** One counter a rest returns: from its value now to its maximum. */
export interface RestLine { id: string; name: string; from: number; to: number }

/** A short rest returns what is marked short; a long rest what is marked long and what is marked short. */
const returns = (c: Counter, kind: RestKind): boolean => c.reset === 'short' || (kind === 'long' && c.reset === 'long');

/** The counters the rest returns, in the sheet's order: marked for it, with a maximum, below it. */
export function restPlan(counters: readonly Counter[], kind: RestKind): RestLine[] {
  return counters.filter((c) => returns(c, kind) && c.max !== null && c.cur < c.max).map((c) => ({ id: c.id, name: c.name, from: c.cur, to: c.max as number }));
}

/** The counters after the rest: exactly those of restPlan at their maximum. Nothing to return answers the same list. */
export function applyRest(counters: readonly Counter[], kind: RestKind): Counter[] {
  const ids = new Set(restPlan(counters, kind).map((l) => l.id));
  if (ids.size === 0) return counters as Counter[];
  return counters.map((c) => (ids.has(c.id) ? { ...c, cur: c.max as number } : c));
}

/** Death saves are shown and kept at 0 hit points and below only. */
export const deathSavesShown = (hp: number): boolean => hp <= 0;

/** Above 0 hit points the marks are clear: a heal wipes them, and marks set while standing are not kept. Unchanged: the same object. */
export function settleDeathSaves<T extends { vitals: Pick<Vitals, 'hp'>; deathSaves: DeathSaves }>(c: T): T {
  if (deathSavesShown(c.vitals.hp) || (c.deathSaves.ok === 0 && c.deathSaves.fail === 0)) return c;
  return { ...c, deathSaves: { ok: 0, fail: 0 } };
}
