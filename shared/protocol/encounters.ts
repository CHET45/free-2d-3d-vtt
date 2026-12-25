// Prepared encounters (shared/encounter.ts), the GM's alone: no player is told that there are any.

import type { Encounter } from '../encounter.ts';
import type { Id, TokenAura, Vec3 } from '../model.ts';

/** One figurine to put down: the page chose the spot, for only it knows the floor of a scene of code. `hidden`: absent, it comes hidden; `aura`, `height`: of a copy. */
export interface EncounterSpot { char: Id; p: Vec3; ry: number; label: string | null; hidden?: boolean; aura?: TokenAura; height?: number }

export interface EncounterRequests {
  /**
   * GM only: the figurines as they stand become an encounter, or take the place of those in `id`. Left out (`left` counts
   * them) are players' characters, who go with the party, and summoned figurines. The rest are its figurines on the
   * scene from now on (`TokenView.encounter`).
   */
  'encounter:save':  { req: { id?: Id; name?: string; tokens: Id[] };        res: { id: Id; left: number } };
  /** GM only: another name, deleted, or brought back; `turns`: whether it goes into the order of turns as it is put down. */
  'encounter:set':   { req: { id: Id; name?: string; turns?: boolean; gone?: boolean }; res: {} };
  /**
   * GM only: puts its figurines down, all hidden, with the hit points of their sheets. `left`: those whose character is
   * deleted, has a player by now, or is unique and stands on the scene already. Too many for the scene: none is put.
   * An encounter with `turns` goes into the order of turns too (`join` with `roll` of turns.ts), as one step of Ctrl+Z.
   * Without `id` they are copies of figurines (engine/gm/table/copy.ts), of no encounter.
   */
  'encounter:place': { req: { id?: Id; figures: EncounterSpot[] };            res: { ids: Id[]; left: Id[] } };
}

export interface EncounterEvents {
  /** To the GM's screens: one encounter as it is now; null: it is no more. */
  encounter(e: { id: Id; now: Encounter | null }): void;
}
