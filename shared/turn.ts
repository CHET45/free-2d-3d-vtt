// The fight by rounds: one round counter for the table, moved on by the GM's «Следующий раунд» and
// taken back by «Назад»; no turns, no initiative, players act freely. Pure: the server and the page both run it.
// Every lasting thing (conditions, lasting effects, zones) counts its rounds by the difference of two states.

import { LIMITS } from './limits.ts';
import type { TurnState } from './model.ts';

/** The round a table starts in, and the one a table without a counter reads as. */
export const FIRST_ROUND = 1;

/** The round of a state; a table without one is in the first. */
export function roundOf(t: TurnState | null | undefined): number {
  return t?.round ?? FIRST_ROUND;
}

/** «Следующий раунд»: the counter one up (at most the top of LIMITS.rounds); the same object at the top. */
export function nextRound(t: TurnState | null | undefined): TurnState {
  const round = Math.min(LIMITS.rounds[1], roundOf(t) + 1);
  return t && t.round === round ? t : { round };
}

/** «Назад»: the counter one down; null in the first round, where there is nothing to take back. */
export function backRound(t: TurnState | null | undefined): TurnState | null {
  const round = roundOf(t);
  return round <= FIRST_ROUND ? null : { round: round - 1 };
}

/** Rounds between two states of the table; negative when it went back. */
export function roundsPassed(before: TurnState | null | undefined, after: TurnState | null | undefined): number {
  return roundOf(after) - roundOf(before);
}

/**
 * A stored counter, or a file of the old fight by turns (`{ round, seq, active, order, undo }`): its round, at least the
 * first. null when there is no round to read.
 */
export function readRound(raw: unknown): TurnState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = (raw as { round?: unknown }).round;
  if (typeof r !== 'number' || !Number.isFinite(r)) return null;
  return { round: Math.min(LIMITS.rounds[1], Math.max(FIRST_ROUND, Math.round(r))) };
}
