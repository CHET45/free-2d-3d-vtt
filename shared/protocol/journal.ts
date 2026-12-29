// The journal of the table: messages, the pictures the GM shows, the lines a viewer gets.

import type { AssetId, Id } from '../model.ts';
import type { CastSave } from './casts.ts';
import type { RollPart } from '../dice.ts';
import type { RollEvent } from './rolls.ts';

/**
 * Who a message of the journal is for: everyone at the table; the GM (and the sender's own screens); or, from a player,
 * one other player named in `names` (and the sender's screens, and the GM's), while `Policy.playerMessages` is on.
 */
export type SayTo = 'all' | 'gm' | 'player';
export interface SayRequest {
  /** One line, 1..LIMITS.sayText characters after cleaning. */
  text: string;
  to: SayTo;
  /**
   * With `to: 'gm'`, GM only: a private line to these players, who read it besides the GM's screens. With `to: 'player'`,
   * a player only, while `Policy.playerMessages` is on: the one player it goes to, not himself.
   */
  names?: string[];
}

/**
 * What the GM shows: a picture with his words under it, or a text (a letter, a note, an inscription) under a title; one of
 * `asset` and `text` at least. `title`: what the players read under the picture or over the text; '' for none. `text`:
 * paragraphs, 1..LIMITS.handoutText characters.
 */
export interface ShownPicture { id: Id; asset?: AssetId; title: string; text?: string }

/** A picture the GM has prepared: his deck, in the order he shows it. */
export interface DeckPicture { asset: AssetId; title: string }

/** A figurine as a line of the journal names it: its label, else its character's name, as the table shows it. */
export interface JournalFigure { token: Id; name: string }

/**
 * The saving throw of a target of a cast. `by`: the player who was asked for it, '' for the table's own dice; `roll`
 * null: he has not rolled yet. `formula`: what was thrown; `sheet`: what his sheet gave then, when it could be read. A
 * player may throw something else, with a blessing on him or by a slip, and the GM sees it.
 */
export interface JournalSave { token: Id; by: string; roll: { parts: RollPart[]; total: number; formula: string; sheet?: string } | null }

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
    /** The id of the ability: its name may be told in another language here than in a roll. Absent in the lines of an older server. */
    ability?: Id;
    /** The scene it was cast on: the ids of its figurines are of that one alone. Absent in the lines of an older server. */
    scene?: string;
    /** The saving throw the ability asked for, as its card and the caster's sheet had it then; absent without one and in the lines of an older server. */
    save?: CastSave;
    /** The saving throws the GM asked for at this line (`cast:saves`), one of a target; absent before he did. */
    saves?: JournalSave[];
    /** How many presses of «Урон целям» at this line changed somebody's hit points and were not taken back; absent for none. */
    dealt?: number;
    /** Targets no player who got the cast sees. */
    unseen: JournalFigure[];
    /** Who stands in the area of a player's cast out of his sight: not among its targets, he has no way to name them. */
    also?: JournalFigure[];
    /** The caster stands in the area of his own cast: not among its targets either. */
    self?: true;
    /** The ability is on its caster alone: nobody is picked, he is the one it is for. */
    onSelf?: true;
    /** A cast for everybody that no player got: none of them sees its caster. */
    missed?: true;
    /** The ability takes nobody, not even its caster: there is no damage and no healing to give out. */
    alone?: true;
    /** Whether it hurts its targets or heals them, by its dice and its words; absent: it does not say, or both. */
    deals?: 'dmg' | 'heal';
    /** Feet beyond the range; null within it or without one. */
    over: number | null;
    /** The range it was beyond, feet, as the ability had it then; only with `over`, and none in a line kept from before. */
    range?: number;
  };
}

/** Which kind of service line: only the GM gets these, and only while his journal shows them, but for those of his helper. */
export type JournalServiceWhat = 'mark' | 'ruler' | 'move' | 'vitals' | 'appear' | 'state' | 'turn';

/**
 * One line of a journal, as this viewer may know it. `id`: opaque and unique (shared/journal.ts); it counts nothing, so
 * the lines this viewer lacks leave no trace in the ones it gets. A page keeps lines in the order they came, and by id.
 * `at`: server clock, ms.
 */
export type JournalEntry =
  /** A roll at the moment it was shown, to the same audience as the event `roll` (in the history only; live it is that event). */
  /** `dealt`, GM sockets only: how many presses of «Нанести урон» at this damage of an attack stand (shared/step.ts); absent for none. */
  | { id: string; at: number; kind: 'roll'; roll: RollEvent; dealt?: number }
  | { id: string; at: number; kind: 'cast'; cast: JournalCast }
  /** The round of the table changed ('round'; 'start' and 'stop' only in lines of the old fight by turns). */
  | { id: string; at: number; kind: 'round'; phase: 'start' | 'round' | 'stop'; round: number }
  /**
   * A message. `by`: the player's name; '' for the GM. `names`: in a private line of the GM, his screens get the names of
   * all he wrote to, a player his own name alone; in a line of a player to a player (`to: 'player'`), the one he wrote to.
   * `mark`: no message but a line across the journal (shared/journal.ts `isMark`), the GM began to record a session; a page
   * of before, which does not know it, shows its `text` as a message of the GM.
   */
  | { id: string; at: number; kind: 'say'; by: string; role: 'gm' | 'player'; to: SayTo; text: string; names?: string[]; mark?: 'session'; give?: GiftLine }
  /**
   * A picture or a text the GM showed (ShownPicture), for those he showed it to. `to`, GM sockets only: their names, null
   * for everyone. `shelf`: of a time the GM took back or of a journal lost; the shelf alone shows it.
   */
  | { id: string; at: number; kind: 'picture'; asset?: AssetId; title: string; text?: string; to?: string[] | null; shelf?: true }
  /** A service line, Russian, ready to show. GM sockets only, while «служебные» is on; what his helper did, always (shared/journal.ts `isHelperLine`). */
  | { id: string; at: number; kind: 'service'; what: JournalServiceWhat; text: string };

/**
 * A thing handed over, or taken back: `char` got it or gave it away. The `text` of its line says the same in Russian. `back`,
 * GM sockets only: what a player gave, 'can': the GM may send it back (`item:back`); 'done': he has.
 */
export interface GiftLine { what: 'got' | 'gone'; char: string; item: string; qty: number; back?: 'can' | 'done' }

export interface JournalRequests {
  /** A message of the journal; `id` is its line. */
  'say':            { req: SayRequest;                                               res: { id: string } };
  /**
   * GM only: a picture of the campaign or a text (ShownPicture: one of `asset` and `text` at least) over the screens of
   * these players (null: of everybody, watchers too), as the event `picture`, and a line in the journal of each.
   * `screens`: how many screens got it now.
   */
  'picture:show':   { req: { asset?: AssetId; title: string; text?: string; to: string[] | null }; res: { screens: number } };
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
  /** GM sockets only: a line this socket has, as it is now (the saving throws of a cast come one by one). It keeps its place. */
  'journal:line'(e: JournalEntry): void;
  /** The GM shows this screen a picture or a text; null: he takes it off. */
  picture(p: ShownPicture | null): void;
  /** GM sockets only: the pictures he has prepared, the whole deck after every change of it. */
  deck(deck: DeckPicture[]): void;
  /** GM sockets only: `Snapshot.pictureUp` as it is after a show, a taking off or a forgotten line. */
  'picture:up'(on: boolean): void;
  /**
   * The newest lines of this socket's journal, as `Snapshot.journal`, after a rename, a forgotten picture and `journal:service`. It
   * replaces what the page holds.
   */
  'journal:history'(list: JournalEntry[]): void;
}
