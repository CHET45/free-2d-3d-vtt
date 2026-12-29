// Rolls: the server draws the faces, the total follows from them.

import type { RollPart } from '../dice.ts';
import type { Id } from '../model.ts';

/**
 * Who sees a roll besides the roller. 'all': everyone, watchers too. 'gm': the roller and the GM's screens (for the GM
 * that is «никто из игроков»). 'me': only the roller: a player's every screen of that name, the GM's every GM screen (a
 * socket is no identity: a page that reconnects is a new one).
 */
export type RollVis = 'all' | 'gm' | 'me';
/** Where a roll was made: a row of the sheet or the tray ('free'). `ref` names the row (a skill, a save, an attack); '' for none. */
export interface RollFrom { kind: 'skill' | 'save' | 'ability' | 'attack' | 'damage' | 'init' | 'free'; ref: string }
/**
 * What a roll is called when no row of the sheet names it, in parts, so that each reader's page says it in its own
 * language. `of`: the name of the ability or the attack as its file or its sheet has it.
 * `cast`: the hit (`far`: past the near range) or the damage of an ability; `damage`: that of an attack of the sheet,
 * with `crit` its dice rolled twice after a natural twenty and `hit` the roll (`RollEvent.id`) whose «Урон» was pressed;
 * `magic`: the attack with cursed energy or spells; `make`: the check of making `thing`, which the server alone rolls
 * (`of` left out: «Созидание»).
 */
export type RollSaid =
  | { kind: 'cast'; of: string; part: 'hit' | 'far' | 'damage' | 'heal' }
  | { kind: 'damage'; of: string; crit?: true; hit?: Id }
  | { kind: 'magic'; energy: boolean }
  | { kind: 'make'; of?: string; thing: string; dc: number };
export interface RollRequest {
  /** A dice formula (shared/dice.ts), at most LIMITS.rollFormula characters. */
  formula: string;
  /** What is rolled, in the words of the page that rolls; '' for none. */
  label: string;
  /** The same in parts, when it is not a free text. */
  said?: RollSaid;
  vis: RollVis;
  from?: RollFrom;
  /** The character the roll is for (a sheet's row or cell): a player's own, any for the GM. Left out for a free roll. */
  char?: Id;
  /** The figurine of `char` the roll is for, when the page knows which of them. */
  token?: Id;
  /** The answer to a request of the GM (`AskedRoll.id`): one per player; its visibility narrows this roll's. */
  ask?: Id;
}

export interface RollFigure { token: Id; name: string }

/** A roll as the server made it: the faces are drawn on the server, the total follows from them. */
export interface RollEvent {
  id: Id;
  /** Server clock, ms, when the server drew the faces. */
  t0: number;
  /** t0 + LIMITS.rollMaxMs: the others get the roll at this moment at the latest. */
  until: number;
  /** The player's name; '' when the GM rolled. */
  by: string;
  role: 'gm' | 'player';
  /** The canonical text of the formula. */
  formula: string;
  label: string;
  said?: RollSaid;
  vis: RollVis;
  from: RollFrom | null;
  /** The character the roll is for, with its name at the time of the roll; null for a free roll. */
  char: { id: Id; name: string } | null;
  /**
   * The figurine the roll is for, with its name at the time of the roll, when that is not the character's («Гоблин 2»):
   * only for a viewer who reads this name on the scene. Absent: the roll goes by the character.
   */
  figure?: RollFigure;
  /** Term by term, with every face in the order the dice were thrown. */
  parts: RollPart[];
  total: number;
}

/** What the GM asks to roll: a row every sheet has (`isAskRow` of shared/sheet.ts), or a formula. */
export type AskWhat = { kind: 'row'; row: string } | { kind: 'formula'; formula: string };

/** A request of the GM as a player he asked gets it: neither who else was asked nor what they rolled. */
export interface AskedRoll {
  id: Id;
  what: AskWhat;
  /** The GM's words beside it; '' for none. */
  note: string;
  /** Who will see the answer: 'gm' is the roller and the GM, whatever the roller's tray says. */
  vis: 'all' | 'gm';
  /** The character the answer is for, his own, and its figurine, when the GM asks for one of them (`cast:saves`); the server rolls for no other. */
  char?: Id;
  token?: Id;
}

/** A request as the GM gets it. An answer without `roll`: not rolled yet; null: the dice are rolling. */
export interface RollAsk extends AskedRoll {
  answers: Array<{ name: string; roll?: RollEvent | null }>;
}

export interface RollRequests {
  /** The roller's socket gets `roll:throw` at once; everyone `vis` allows gets `roll` at landing or at `until`. */
  'roll':           { req: RollRequest;                                              res: { id: Id; t0: number; until: number } };
  /** The roller's page: the dice of this roll have stopped. A roll that is no longer open answers ok and changes nothing. */
  'roll:landed':    { req: { id: Id };                                               res: {} };
  /** GM only: asks these players for a roll. They get `asked`; nobody else gets anything. Kept until closed, over a restart too. */
  'roll:ask':       { req: { to: string[]; what: AskWhat; note: string; vis: 'all' | 'gm' }; res: { id: Id } };
  /** GM only: closes a request, whoever has not answered it. */
  'roll:unask':     { req: { id: Id };                                               res: {} };
}

export interface RollEvents {
  /**
   * The rolling socket only, right after its request: the faces to stop the 3D dice on. The total is in it, but the page
   * keeps it hidden until the dice land or `roll` with this id arrives.
   */
  'roll:throw'(r: RollEvent): void;
  /** A roll shown: to every socket `vis` allows, the roller's included, when the roller's dice landed or at `until`. */
  roll(r: RollEvent): void;
  /** A player's sockets only: the requests that wait for this player, the whole list on every change of it. */
  asked(list: AskedRoll[]): void;
  /** GM only: the open requests with their answers, the whole list on every change. */
  asks(list: RollAsk[]): void;
}
