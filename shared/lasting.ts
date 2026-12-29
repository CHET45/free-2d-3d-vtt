// Lasting things of the table in rounds: how a duration reads on a chip and in its details, the same
// for conditions, lasting effects, zones and the states a cast set; and what lasting effects add to Защита while they
// last: shown in the number and its breakdown with their source, never written into the sheet (campaign rule: the table
// does not change Defense). Pure.

import type { CalcNum, CalcPart } from './sheet-calc.ts';
import { HIDDEN_FEATURE } from './sheet-calc.ts';
import { t } from './i18n.ts';

/** A duration in rounds: `left` of `of` rounds of the table, counting the round now; null: until taken off. */
export type Rounds = { left: number; of: number } | null;

/**
 * Lasting things the table went back past the beginning of: `left` never exceeds `of`, so how many rounds before its
 * first one a thing stands is kept here, by its key, and those rounds cost it nothing on the way forward again. Memory
 * only, as what ran out is (server/conditions.ts).
 */
export interface Unbegun {
  /** The rounds of these `n` (negative: the table went back) that count for the thing. Asked once per change of the round. */
  passed(key: string, r: { left: number; of: number }, n: number): number;
  /** The things that are gone for good. */
  forget(gone: (key: string) => boolean): void;
}
export function createUnbegun(): Unbegun {
  const ahead = new Map<string, number>();
  return {
    passed(key, r, n) {
      // a duration changed by hand meanwhile counts from where the hand put it
      const was = r.left === r.of ? (ahead.get(key) ?? 0) : 0;
      const over = r.left + was - n - r.of;
      if (over > 0) ahead.set(key, over);
      else ahead.delete(key);
      return n - was;
    },
    forget(gone) {
      for (const key of [...ahead.keys()]) if (gone(key)) ahead.delete(key);
    },
  };
}

/** Which round of its duration a lasting thing is in (1 in the round it began) and of how many; null without an end. */
export function roundsSpan(r: Rounds): { at: number; of: number } | null {
  if (r === null) return null;
  const of = Math.max(1, r.of);
  return { at: Math.min(of, Math.max(1, of - r.left + 1)), of };
}

/** «2/3»: the round of the duration it is in and of how many; «∞» without an end. */
export function roundsLabel(r: Rounds): string {
  const s = roundsSpan(r);
  return s === null ? '∞' : `${s.at}/${s.of}`;
}

/** The round of the table a lasting thing began in, from the round now and what is left of it; null without an end. */
export function startRound(now: number, r: Rounds): number | null {
  const s = roundsSpan(r);
  return s === null ? null : Math.max(1, now - (s.at - 1));
}

/** «ещё 2 р.» (the round now counted), «последний раунд», «пока не снимут». */
export function roundsLeft(r: Rounds): string {
  if (r === null) return UNTIL_REMOVED;
  return r.left <= 1 ? t('последний раунд') : t`ещё ${r.left} р.`;
}

/**
 * A name with what is left of it, for a chip: «Испуган · ещё 2 р.», «Испуган · последний раунд», «Сбит с ног ∞». Not
 * «Испуган 1/2»: beside a name the round of the duration read as a half.
 */
export const lastingLabel = (name: string, r: Rounds): string => (r === null ? `${name} ∞` : `${name} · ${roundsLeft(r)}`);

/** What the addend needs of an effect as a viewer got it: its source's name (null: not to be named), its addend, its end. */
export interface DefenseSource { name: string | null; defense?: number | 'ce'; ends: Rounds }

const UNTIL_REMOVED = t('пока не снимут');

/**
 * Защита with the addends of lasting effects on top of what the server computed (`base`, its value the override when one
 * stands): 'ce' adds the modifier of the stat of cursed energy (`mods[ce]`, 0 without one), a number itself. `base` is
 * returned as it is when nothing adds.
 */
export function lastingDefense(base: CalcNum, effects: Iterable<DefenseSource>, mods: readonly number[], ce: number | null): CalcNum {
  const parts: CalcPart[] = [];
  for (const e of effects) {
    if (e.defense === undefined) continue;
    const n = e.defense === 'ce' ? (ce === null ? 0 : (mods[ce] ?? 0)) : e.defense;
    parts.push({ label: e.name ?? HIDDEN_FEATURE, n, note: roundsLeft(e.ends) });
  }
  if (parts.length === 0) return base;
  return { value: base.value + parts.reduce((s, p) => s + p.n, 0), parts: [...base.parts, ...parts], override: base.override };
}
