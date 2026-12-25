// The journal of the table: messages, the pictures the GM shows, the lines a viewer gets.

import type { AssetId, Id } from '../model.ts';
import type { RollEvent } from './rolls.ts';

/** Who a message of the journal is for: everyone at the table, or the GM (and the sender's own screens). */
export type SayTo = 'all' | 'gm';
export interface SayRequest {
  /** One line, 1..LIMITS.sayText characters after cleaning. */
  text: string;
  to: SayTo;
  /** GM only, with `to: 'gm'`: a private line to these players, who read it besides the GM's screens. */
  names?: string[];
}

/** A picture the GM shows. `title`: his words under it, which the players read; '' for none. */
export interface ShownPicture { id: Id; asset: AssetId; title: string }

/** A picture the GM has prepared: his deck, in the order he shows it. */
export interface DeckPicture { asset: AssetId; title: string }

/** A figurine as a line of the journal names it: its label, else its character's name, as the table shows it. */
export interface JournalFigure { token: Id; name: string }

/** A cast as this viewer's journal tells it: only the figurines this viewer sees. */
export interface JournalCast {
  /** The cast's id, as in CastEvent. */
  id: Id;
  /** The caster's player; '' when the GM cast it. */
  by: string;
  /** The ability's name and icon. */
  ability: string;
  icon: { glyph: string; color: string };
  caster: JournalFigure;
  targets: JournalFigure[];
  /** GM sockets only. */
  gm?: {
    audience: 'all' | 'gm';
    /** Area targets players do not see. */
    unseen: JournalFigure[];
    /** Feet beyond the range; null within it or without one. */
    over: number | null;
  };
}

/** Which kind of service line: only the GM gets these, and only while his journal shows them. */
export type JournalServiceWhat = 'mark' | 'ruler' | 'move' | 'vitals' | 'appear' | 'state' | 'turn';

/**
 * One line of a journal, as this viewer may know it. `id`: opaque and unique (shared/journal.ts); it counts nothing, so
 * the lines this viewer lacks leave no trace in the ones it gets. A page keeps lines in the order they came, and by id.
 * `at`: server clock, ms.
 */
export type JournalEntry =
  /** A roll at the moment it was shown, to the same audience as the event `roll` (in the history only; live it is that event). */
  | { id: string; at: number; kind: 'roll'; roll: RollEvent }
  | { id: string; at: number; kind: 'cast'; cast: JournalCast }
  /** The round of the table changed ('round'; 'start' and 'stop' only in lines of the old fight by turns). */
  | { id: string; at: number; kind: 'round'; phase: 'start' | 'round' | 'stop'; round: number }
  /**
   * A message. `by`: the player's name; '' for the GM. `names`: only in a private line of the GM; his screens get the names
   * of all he wrote to, a player his own name alone.
   */
  | { id: string; at: number; kind: 'say'; by: string; role: 'gm' | 'player'; to: SayTo; text: string; names?: string[] }
  /**
   * A picture the GM showed, for those he showed it to. `to`, GM sockets only: their names, null for everyone. `shelf`: from
   * before this evening or recording; the pictures alone show it, it is no line of this evening.
   */
  | { id: string; at: number; kind: 'picture'; asset: AssetId; title: string; to?: string[] | null; shelf?: true }
  /** A service line, Russian, ready to show. GM sockets only, while «служебные» is on. */
  | { id: string; at: number; kind: 'service'; what: JournalServiceWhat; text: string };

export interface JournalRequests {
  /** A message of the journal; `id` is its line. */
  'say':            { req: SayRequest;                                               res: { id: string } };
  /**
   * GM only: a picture of the campaign over the screens of these players (null: of everybody, watchers too), as the event
   * `picture`, and a line in the journal of each. `screens`: how many screens got it now.
   */
  'picture:show':   { req: { asset: AssetId; title: string; to: string[] | null };   res: { screens: number } };
  /** GM only: takes it off every screen; the lines of the journal stay. */
  'picture:hide':   { req: {};                                                       res: {} };
  /** GM only: a shown picture leaves the journal and the shelf of everyone; `id` is its line. */
  'picture:forget': { req: { id: string };                                           res: {} };
  /** GM only: his deck as it is now, the whole of it. His screens get it as the event `deck`. */
  'picture:deck':   { req: { deck: DeckPicture[] };                                  res: {} };
  /**
   * GM only: this screen's journal shows the service lines (marks, moves, sheets, appearances, states) or not. The
   * server answers with `journal:history` for the new choice before the ack. Every connect starts without them.
   */
  'journal:service': { req: { on: boolean };                                         res: {} };
}

export interface JournalEvents {
  /**
   * One new line of this socket's journal. A roll comes as the event `roll` instead, which is its line: the same
   * audience, the same moment; the history carries it as a line of kind 'roll'.
   */
  journal(e: JournalEntry): void;
  /** The GM shows this screen a picture; null: he takes it off. */
  picture(p: ShownPicture | null): void;
  /** GM sockets only: the pictures he has prepared, the whole deck after every change of it. */
  deck(deck: DeckPicture[]): void;
  /**
   * The newest lines of this socket's journal, as `Snapshot.journal`, after a rename, a forgotten picture and `journal:service`. It
   * replaces what the page holds.
   */
  'journal:history'(list: JournalEntry[]): void;
}
