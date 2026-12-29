// Characters: making one, taking one, every change of the sheet.

import type { ConditionSet } from '../conditions.ts';
import type {
  AssetId, Attack, Bar, BarCell, BioBlock, Condition, CounterReset, CustomSkill, DeathSaves, DiaryEntry, DiceLook,
  Feature, Id, Item, Look, Page, Person, Prof, Section, Vis,
} from '../model.ts';
import type { RestKind } from '../rest.ts';
import type { UndoLeft } from './undo.ts';

export type CounterOp =
  /** `id` absent: the server makes one; present and taken: another is made. `reset` absent: 'none'. */
  | { op: 'add'; name: string; cur: number; max: number | null; id?: Id; reset?: CounterReset }
  /** `was`: `cur` is a step from this value the sender saw, not a number to set; `over`: as in `VitalsSet`. */
  | { op: 'set'; id: Id; cur?: number; was?: number; over?: number; max?: number | null; name?: string }
  | { op: 'remove'; id: Id }
  /** A permutation of the current ids. */
  | { op: 'order'; ids: Id[] };

/** `base` = textTag of the text the edit started from. A mismatch is `conflict` with `current` = the stored text. */
export interface TextEdit { base: string; text: string }
/**
 * `was`: what the sender saw of a number he changed by a step (a press of «−», damage, healing, «+5»). The server adds the
 * difference to the number of this moment (shared/vitals.ts). Without it the number is set as it is.
 * `over`: what of the step had no room on the sender's number, signed as the step is: 10 of damage to one who had 2 are
 * `hp: 0, was: { hp: 2 }, over: { hp: -8 }`, and take 10 from him who was healed meanwhile. Damage puts all of it in `hp`.
 */
export interface VitalsSet { hp?: number; hpMax?: number; hpTemp?: number; was?: { hp?: number; hpTemp?: number }; over?: { hp?: number; hpTemp?: number } }

export interface CharPatch {
  name?: string;
  subtitle?: string;
  portrait?: AssetId | null;
  /** Whole object. */
  look?: Look;
  /** Whole array of six. */
  stats?: number[];
  defense?: number;
  speed?: number;
  /** 0: none. */
  nightSight?: number;
  vitals?: VitalsSet;
  counters?: CounterOp[];
  notes?: TextEdit;
  /** GM: any list of existing abilities; owner: a permutation of the current list. */
  abilities?: Id[];
  // GM only:
  gmNotes?: TextEdit;
  owner?: string | null;
  kind?: 'pc' | 'npc';
  unique?: boolean;
}

/** The lists of the sheet whose elements have ids. `items` is the inventory of records; `people`, `diary`, `pages` are records too. */
export interface SheetElements {
  customSkills: CustomSkill; attacks: Attack; features: Feature; sections: Section; bio: BioBlock;
  people: Person; diary: DiaryEntry; items: Item; pages: Page;
}
export type SheetList = keyof SheetElements;

/** Members of the sheet set as a whole value. `inventoryVis`: the visibility of the sender's own items of the inventory. */
export interface SheetSet {
  level?: number; class?: string; origin?: string; profession?: string; ceAbility?: number | null; wealth?: number | null;
  saves?: Prof[]; conditions?: Condition[]; deathSaves?: DeathSaves; dice?: DiceLook; bar?: Bar; inventoryVis?: Vis;
}

type SheetAdd = { [L in SheetList]: {
  op: 'add'; list: L;
  /**
   * The new element. `id` absent: the server makes one; present: it must be free. `vis` absent (where the element has one):
   * 'me' from the owner, 'gm' from the GM.
   */
  item: Omit<SheetElements[L], 'id' | 'vis' | 'by'> & { id?: Id; vis?: Vis };
} }[SheetList];
/** The author (`by`) is the server's to stamp: no request names it. */
type SheetPatch = { [L in SheetList]: { op: 'patch'; list: L; id: Id; set: Partial<Omit<SheetElements[L], 'id' | 'by'>> } }[SheetList];

/**
 * One change of the sheet of version 2. The GM never gets an element whose visibility is 'me' (or the inventory while it is
 * 'me'): for him such an element does not exist, and he cannot make one.
 */
export type SheetOp =
  | { op: 'set'; set: SheetSet }
  /** Proficiency in one of the 18 skills; 0 takes it away. */
  | { op: 'skill'; id: string; prof: Prof }
  /** A manual replacement of a computed number; null clears it. */
  | { op: 'override'; key: string; value: number | null }
  /** What version 1's counter ops do not carry. */
  | { op: 'counter'; id: Id; reset?: CounterReset; pinned?: boolean }
  | SheetAdd
  | SheetPatch
  /** Removing what is not there changes nothing. */
  | { op: 'remove'; list: SheetList; id: Id }
  /** A permutation of the ids of the list the sender gets; elements he does not get keep their places. */
  | { op: 'order'; list: SheetList; ids: Id[] }
  /** Appends a line of the quick note to a diary entry, stamped with the server clock. */
  | { op: 'quick'; id: Id; text: string }
  /** «Короткий отдых», «Длинный отдых»: the counters of restPlan (shared/rest.ts) back at their maximum; hit points untouched. */
  | { op: 'rest'; kind: RestKind }
  /** One condition put on or changed (`set`), or taken off (null): withCondition of shared/conditions.ts. */
  | { op: 'condition'; id: string; set: ConditionSet | null }
  /**
   * One position of the bottom panel (`bar`, shared/bar.ts): `cell` put there, or null to empty it, provided the position
   * still holds `was` (what the sender saw), else 'conflict'. A swap is two of them in one patch. So a change made on a
   * stale copy never undoes a cell another screen or the GM's assignment has just placed.
   */
  | { op: 'cell'; at: number; cell: BarCell | null; was: BarCell | null };

/** A patch of a character as `char:patch` carries it: version 1's members and the ops of the sheet of version 2, applied after them. */
export interface CharSet extends CharPatch {
  ops?: SheetOp[];
}

export interface CharCreateReq {
  kind: 'pc' | 'npc';
  name: string;
  /** GM only: copy of an existing character. */
  from?: Id;
  /** Applied in the same step, under the same rules as a patch. The lobby sends { look } here. `ops`: GM only, a whole sheet at once. */
  init?: CharSet;
}
export interface CharPatchReq { id: Id; set: CharSet }

/** Something deleted that can be brought back: a character or a thing of the library, as its copy in backups has it. */
export interface RemovedItem {
  /** The id it had. */
  id: Id;
  /** Which deletion: the file name of the copy. */
  copy: string;
  name: string;
  /** When it was deleted, ms. */
  at: number;
  /** Of a character: whose he was; null: nobody's. */
  owner?: string | null;
}

/** `qty` of one item of the inventory of `from` for `to`. */
export interface ItemGiveReq { from: Id; item: Id; to: Id; qty: number }

export interface CharacterRequests {
  'char:create':    { req: CharCreateReq;                                            res: { id: Id } };
  'char:patch':     { req: CharPatchReq;                                             res: { rev: number } };
  /**
   * A thing handed over: off one inventory and onto the other in one step, into the bag there. A player gives what is on his
   * own sheet to a player character he sees, also while the sheets are locked; 'not-found' alike for a character who is not
   * there and one he may not know of. The GM gives anything he sees to anybody.
   */
  'item:give':      { req: ItemGiveReq;                                              res: {} };
  /**
   * GM only: what a player handed over goes back to the one who gave it, as far as the receiver has it still; `id` is its line of
   * the journal. `done` false: nothing went, `left` says why, and it may be asked for again; without `left` it went back before.
   */
  'item:back':      { req: { id: string };                                           res: { done: boolean; left: UndoLeft[] } };
  'char:claim':     { req: { id: Id };                                               res: {} };
  'char:release':   { req: { id: Id };                                               res: {} };
  'char:delete':    { req: { id: Id };                                               res: {} };
  /** GM only: the deleted characters, newest first, at most LIMITS.removedList. */
  'char:removed':   { req: {};                                                       res: { items: RemovedItem[] } };
  /**
   * GM only: a deleted character back in the campaign, with his owner and without figurines. `id`: the one he has now, another
   * than he had when somebody else took that one meanwhile. `not-found`: brought back already, or the copy is gone.
   */
  'char:restore':   { req: { id: Id; copy: string };                                 res: { id: Id } };
}
