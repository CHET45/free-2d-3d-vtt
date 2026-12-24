// The rounds of the table and the order of turns.

import type { Id } from '../model.ts';

/** What the GM does to the round counter of the table (the fight is by rounds). */
export type TurnOp =
  /** «Следующий раунд»: the counter one up; every lasting thing counts one round. */
  | { kind: 'next' }
  /**
   * «Назад»: the counter one down, what ran out in that round comes back; nothing in the first round. With an order of
   * turns: the turn before this one, which from the first of the list is the last of the round before.
   */
  | { kind: 'back' }
  /** Switches the order of turns on, with the visible figurines of the players' characters in it, or off. */
  | { kind: 'queue'; on: boolean }
  /** «Следующий ход»; after the last of the list the next round begins, as by `next`. */
  | { kind: 'pass' }
  /** The turn goes to this figurine; no round passes. */
  | { kind: 'at'; token: Id }
  | { kind: 'join'; tokens: Id[] }
  | { kind: 'leave'; token: Id }
  | { kind: 'init'; token: Id; init: number | null }
  /** 1d20 + initiative of the sheet for everyone in the list who has no number yet. */
  | { kind: 'roll' };

export interface TurnRequests {
  'turn:set':       { req: { op: TurnOp };                                           res: {} };
}
