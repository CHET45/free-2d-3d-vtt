// The GM's steps in one order (server/undo.ts): what Ctrl+Z takes back, whatever it was.

/** A step as its button names it. `label`: Russian, phrases the page translates (`heard`), what was done and on a second
 * line to whom, when there is somebody. `n`: which step it is, given back in `undo:step`. */
export interface UndoTop { n: string; label: string }
/** What the next Ctrl+Z takes back and what Ctrl+Shift+Z does again; null: nothing. */
export interface UndoHead { back: UndoTop | null; again: UndoTop | null }

/**
 * A part of a step that did not come back whole, and whose it was ('' for what is nobody's).
 * 'changed': somebody changed it since, and it stays as it is now; 'part': the hit points or a counter changed since,
 * so only the difference the step made was returned; 'there': the figurine's character stands on the scene already; 'gone': the
 * character or the figurine is no more; 'over': the condition's rounds ran out meanwhile; 'full': no room on the scene;
 * 'turns': the order of turns went on; 'door': the door was moved since. Of a thing handed over: 'spent': the one who had it
 * has it no more, and nothing came back; 'less': he had only a part of it left, and that part came back; 'edited': it came back as it
 * was given, without what was written on it since; 'bag': no room on the sheet it goes to, and it stays where it is;
 * 'other': under its id stands a thing of another name or with other gifts, which stays;
 * 'cell': the thing came back, its cell found no place on a full panel; 'unkept': the journal takes no write, and after a restart the
 * line will not know that the thing went back.
 */
export interface UndoLeft { why: 'changed' | 'part' | 'there' | 'gone' | 'over' | 'full' | 'turns' | 'door' | 'spent' | 'less' | 'edited' | 'bag' | 'other' | 'cell' | 'unkept'; who: string }

export interface UndoRequests {
  /**
   * GM only: the newest step of all is taken back, or with `again` the one taken back last is done again. `n` names the
   * step the button showed; refused 'stale' when another one is on top by now. `done` false: nothing of the step was
   * left to take back, and it is forgotten. Any request may carry `step` beside its own members (as `rid`, not part of
   * the request): the GM's requests with the same one are one step. That of «Урон целям» names the line of the cast
   * (shared/step.ts `castStep`), which wears `JournalCast.gm.dealt` while the step stands; with a number of presses its
   * page knew of, it is refused 'dealt' when more of them stand by now.
   */
  'undo:step': { req: { n: string; again?: boolean }; res: { label: string; done: boolean; left: UndoLeft[] } };
}

export interface UndoEvents {
  /** GM only: the two tops, on connect and whenever they change. */
  undo(h: UndoHead): void;
}
