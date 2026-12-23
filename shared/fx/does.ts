// What a cast changes on the table besides its animation, as pure arithmetic that the server applies
// and a page reads: the most a choice may spend, the counter it spends, and a rig state after a cast. Pure.

import { ceStat } from '../cursed-energy.ts';
import { LIMITS } from '../limits.ts';
import type { AbilityChoice, AbilityDoes, Counter, TokenState } from '../model.ts';

/** The modifier of a score: 10 and 11 give 0. */
const modOf = (score: number): number => Math.floor((score - 10) / 2);

/**
 * The most points a choice may spend for a character: its number, or the modifier of the stat of cursed energy ('ce'),
 * the same stat the sheet reads (ceStat: the chosen one, else Wisdom or Charisma).
 */
export function choiceMax(choice: AbilityChoice, c: { stats: readonly number[]; ceAbility: number | null }): number {
  if (choice.max !== 'ce') return choice.max;
  const score = c.stats[ceStat(c)];
  return Math.max(choice.min, score === undefined ? choice.min : modOf(score));
}

/** The counter a choice spends, from the vitals that hold it; undefined when there is none. */
export const choiceCounter = (choice: AbilityChoice, counters: readonly Counter[]): Counter | undefined =>
  counters.find((x) => x.id === choice.counter);

/** Feet between a caster and the companion it calls out beside itself (a cast on oneself). */
export const SUMMON_BESIDE_FT = 5;

/**
 * Where a summon on oneself puts the companion: five feet to the caster's right, on the caster's floor. Facing `ry` looks
 * along (sin ry, 0, cos ry); with +Y up the right hand is (−cos ry, 0, sin ry).
 */
export function summonSpot(p: readonly number[], ry: number): [number, number, number] {
  const d = SUMMON_BESIDE_FT * 0.3048;
  return [p[0] - Math.cos(ry) * d, p[1], p[2] + Math.sin(ry) * d];
}

/** The lasting rig states after a cast whose `does` is a state; the same list when nothing changes. */
export function statesAfter(
  states: readonly TokenState[] | undefined, does: Extract<AbilityDoes, { kind: 'state' }>, stamp?: { name: string; round: number },
): TokenState[] {
  const list = (states ?? []).map((s) => ({ ...s }));
  const at = list.findIndex((s) => s.id === does.state);
  if (does.clear === true) {
    if (at >= 0) list.splice(at, 1);
    return list;
  }
  const was = at >= 0 ? (list[at].n ?? 1) : 0;
  let n = does.n === 'up' ? was + 1 : (does.n ?? 1);
  if (does.max !== undefined) n = Math.min(n, does.max);
  n = Math.min(Math.max(n, LIMITS.stateN[0]), LIMITS.stateN[1]);
  const next: TokenState = { id: does.state, n };
  // a state a cast set is a lasting effect with a chip: the name of the chain of abilities and the round it began in,
  // which a step up keeps
  if (stamp !== undefined) {
    next.name = at >= 0 ? (list[at].name ?? stamp.name) : stamp.name;
    next.round = at >= 0 ? (list[at].round ?? stamp.round) : stamp.round;
  }
  if (at >= 0) list[at] = next;
  else if (list.length < LIMITS.tokenStates) list.push(next);
  return list;
}
