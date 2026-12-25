// The rounds of the table and the order of turns.

import type { Id } from '../model.ts';

/**
 * What the GM does to the round counter of the table (the fight is by rounds); `done` is a player's too. A step that names
 * the round (and the turn, `at`) it was pressed in does nothing once the table has moved on: two pages that press at once,
 * or one that presses twice, pass one turn and never skip anybody.
 */
export type TurnOp =
  /** «Следующий раунд»: the counter one up; every lasting thing counts one round. */
  | { kind: 'next'; round?: number }
  /**
   * «Назад»: the counter one down, what ran out in that round comes back; nothing in the first round. With an order of
   * turns: the turn before this one, which from the first of the list is the one the round before ended at.
   */
  | { kind: 'back' }
  /** Switches the order of turns on, with the visible figurines of the players' characters in it, or off. */
  | { kind: 'queue'; on: boolean }
  /** «Следующий ход»; after the last of the list the next round begins, as by `next`. */
  | { kind: 'pass'; round?: number; at?: Id | null }
  /**
   * «Закончил ход» of the player whose turn it is, for his figurine `at`: the next turn, as by `pass`. The answer is the
   * same whether the turn passed or was not his any more: it tells nothing of a figurine he does not see.
   */
  | { kind: 'done'; round: number; at: Id }
  /**
   * «Закончить бой»: the first round again and no order of turns. What lasts stays as it is, unless named: `conditions`
   * takes off every condition and lasting effect with a term, `zones` every zone with one (a step of the objects' journal).
   */
  | { kind: 'end'; conditions?: boolean; zones?: boolean }
  /** The turn goes to this figurine; no round passes. */
  | { kind: 'at'; token: Id }
  /** Into the order. `roll`: the order begins when there is none, and those of them without a number get one, as by `roll`;
   * a character with an owner gets none: its player rolls. */
  | { kind: 'join'; tokens: Id[]; roll?: true }
  | { kind: 'leave'; token: Id }
  | { kind: 'init'; token: Id; init: number | null }
  /** 1d20 + initiative of the sheet for everyone in the list who has no number yet. */
  | { kind: 'roll' };

export interface TurnRequests {
  'turn:set':       { req: { op: TurnOp };                                           res: {} };
}
