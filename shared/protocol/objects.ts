// Objects of the scene, the library they come from, and the things abilities make or bring out.

import type { Issue } from '../issue.ts';
import type { Carrier, Id, LibraryItem, MotionCurve, ObjectBody, Piece, Pose, Traits, Vec3 } from '../model.ts';
import type { CatalogItem } from '../objects/traits/jjk/construct.ts';
import type { RemovedItem } from './characters.ts';
import type { RollVis } from './rolls.ts';

/** A new object. Members left out take the defaults named beside them. */
export interface ObjectInit {
  /** Only with a body of kind 'piece': the key the scene file gives it. For a piece the server keeps name, note, solid and walk of the item as the record's `base`. */
  id?: Id;
  body: ObjectBody;
  tpl?: Id | null;            // null
  name: string;
  note?: string;              // ''
  gmNotes?: string;           // ''
  /** World metres; for a piece the displacement. */
  p: Vec3;
  ry?: number;                // 0
  s?: number;                 // 1
  hidden?: boolean;           // false
  /** Default: false for a zone, true for everything else. */
  solid?: boolean;
  walk?: boolean;             // false
  /**
   * Its behaviours (shared/objects/traits), known ones only, each suiting the body; the server makes each fresh (a
   * mechanism stands in its first state from the moment it is added). Hit points, a door, stops, rounds, an effect, the
   * JJK marks: all here; for a piece what its scene file declares.
   */
  traits?: Traits;
}

/** A member left out stays as it is. */
export interface ObjectPatch {
  name?: string; note?: string; gmNotes?: string;
  p?: Vec3; ry?: number; s?: number;
  hidden?: boolean;
  /** Pieces only. */
  gone?: boolean;
  solid?: boolean; walk?: boolean;
  /** The stored kind with new numbers: a shape for a shape, a zone for a zone. Never for a piece. */
  body?: Extract<ObjectBody, { kind: 'shape' | 'zone' }>;
  /**
   * Behaviours to set (a whole new value each) or, with null, to take off; the others stay. Known ones only, each
   * suiting the body; one mechanism takes the others off (`excludes`). A mechanism set anew keeps where it stands when
   * the new one has that state, else it stands in its first.
   */
  traits?: TraitsPatch;
}
/** A change of `traits`: a behaviour's new value, or null to take it off. */
export type TraitsPatch = { [K in keyof Traits]?: Traits[K] | null };

/** The pieces of a break as the GM page computed them. */
export interface WreckInit { colors: string[]; pieces: Piece[] }
/**
 * New resting poses for pieces that lost what they lay on, as the GM page computed them (11.3): of the wreck of the
 * object `id`. `i`: the index of the piece in that wreck. `p` and `q` as in Piece.
 */
export interface RestInit { id: Id; pieces: Array<{ i: number; p: Vec3; q: [number, number, number, number] }> }

/** What the GM does to the objects of the scene. */
export type ObjectOp =
  /** New objects, 1..LIMITS.objectsPerAdd. An item for a piece key that has a record changes nothing and answers that id. */
  | { kind: 'add'; items: ObjectInit[] }
  | { kind: 'patch'; id: Id; set: ObjectPatch }
  /** Deletes records, 1..LIMITS.removeIds ids. For a piece that is "as the file builds it". */
  | { kind: 'remove'; ids: Id[] }
  /**
   * Destroyed now. `hp`: the hit points after the blow, at most 0; absent: 0, or unchanged for an object without hit points.
   * `rest`: pieces of other wrecks that lay on it and fell in the same run; the same journal step.
   */
  | { kind: 'break'; id: Id; hp?: number; wreck: WreckInit; rest?: RestInit[] }
  /** Takes a break back. */
  | { kind: 'mend'; id: Id }
  /** Takes the pieces off the floor; null: every wreck of the scene. */
  | { kind: 'sweep'; ids: Id[] | null }
  /** As it was made: section 6.6. */
  | { kind: 'restore'; ids: Id[] }
  /** 'scene': every piece as the scene file builds it. 'all': also removes everything placed, drawn or left. */
  | { kind: 'reset'; scope: 'scene' | 'all' }
  /** Takes back the newest journal step when `seq` is the stored one. */
  | { kind: 'undo'; seq: number }
  /** Puts back the newest undone step when `seq` is the stored one. */
  | { kind: 'redo'; seq: number }
  /** Pieces that lost what they lay on get new resting poses: 1..LIMITS.restWrecks items. Wrecks and indexes that do not exist are passed over. */
  | { kind: 'rest'; items: RestInit[] }
  /** «Преграды». */
  | { kind: 'block'; on: boolean }
  /** «Игроки не трогают объекты» (`ObjectsFile.handsOff`): a setting of the GM, no journal step. */
  | { kind: 'handsOff'; on: boolean }
  /**
   * The object goes to the named state of its mechanism; every page plays the change from the moment the server stamps.
   * A lever takes the object it is linked to along, in the same journal step.
   */
  | { kind: 'state'; id: Id; to: string }
  /**
   * A timed move: the object goes to its stop `stop`, or to the pose `to` (exactly one of them), from where it stands
   * at the moment the server stamps; every page plays it on the shared clock. `ms`: its length (default: a steady pace
   * for the way); `curve`: default 'ease'; `apex`: how high an 'arc' rises, metres (default: a quarter of the way).
   */
  | { kind: 'move'; id: Id; stop?: string; to?: Pose; ms?: number; curve?: MotionCurve; apex?: number }
  /**
   * The object goes onto a carrier (an object, or a figurine's hand) and rides on it, or, with `by` null, is set down
   * where it stands now. `offset` (metres, the carrier's own axes) and `ry` (radians on top of the carrier's turn): where
   * it sits; either left out keeps where it stands now. The carrier's other records keep theirs.
   */
  | { kind: 'carry'; id: Id; by: Pick<Carrier, 'kind' | 'id'> | null; offset?: Vec3; ry?: number }
  /** The object goes into the hand of the figurine `to`, the middle of its box at the hand (shared/objects/throw.ts). */
  | { kind: 'give'; id: Id; to: Id }
  /**
   * The object is put on the ground: the middle of its bottom at `at` (world, metres), turned `ry` (default as it stands
   * now). It leaves whatever carries it and goes there in a short move every page plays; `ms` its length. `feet`: a
   * figurine lays it down at its own feet, on the side of `at`; the server takes the nearest side with no wall, no
   * closed door and no darkness between, else the spot under the figurine. Nothing for a thing no figurine holds.
   */
  | { kind: 'place'; id: Id; at: Vec3; ry?: number; ms?: number; feet?: true }
  /** GM recovery: revive and detach the object at a ground point in one undo step; item supplies a missing authored object. */
  | { kind: 'recall'; id: Id; at: Vec3; item?: ObjectInit }
  /**
   * The object is thrown along an arc from where it is: to the ground point `at`, where it lies after, or into the hand
   * of the figurine `to`, where it rides after; exactly one of the two. `ms`: the length (default by the way); `apex`:
   * how high it rises above the straight line, metres (default a quarter of the way over the ground).
   */
  | { kind: 'throw'; id: Id; at?: Vec3; to?: Id; ms?: number; apex?: number };

/**
 * «Созидание»: the figurine `caster` makes the catalog item `item` with its point `at` (the middle of its base, within the
 * ability's range) and turn `ry` (default: its front towards the caster). `reaction`: made as a reaction, at the extra
 * price. One journal step; the price comes off the caster's cursed energy (shared/objects/traits/jjk/construct.ts).
 */
/** `noCheck`: made with time and sources instead of the Intelligence check (no roll, no defects). `vis`: who sees the check. */
export interface ConstructReq { caster: Id; item: Id; at: Vec3; ry?: number; reaction?: boolean; noCheck?: boolean; vis?: RollVis }

/**
 * A thing out of the stash of the caster's technique (shared/objects/traits/jjk/stash.ts): `ability` takes (`does` `take`), `item` is
 * the id of an inventory item of the caster's sheet «в тайнике техники». It comes into the caster's hand; one journal step.
 */
export interface StashTakeReq { caster: Id; ability: Id; item: Id }

/**
 * A thing brought out by an ability whose `does` is `make` (server/object-ops.ts `makeThing`):
 * `item` is a library item of its list or an inventory item of the caster's stash; at `at` within its range or, without
 * a point, into the caster's hand. `reaction`, `noCheck` and `vis` as for «Созидание». One journal step with the price.
 */
export interface MakeReq { caster: Id; ability: Id; item: Id; at?: Vec3; ry?: number; reaction?: boolean; noCheck?: boolean; vis?: RollVis }

/** Every answer carries the library as it is on disk afterwards. */
export type LibOp =
  | { kind: 'list' }
  /** Writes campaign/library/<item.id>.json, replacing a file of that id. `item.id` '': the server makes the id from the name. */
  | { kind: 'save'; item: LibraryItem }
  | { kind: 'remove'; id: Id }
  /** A deleted item back: `copy` as the list `removed` names it. Under another id when its own is taken. */
  | { kind: 'restore'; id: Id; copy: string };

/** `removed`: what was deleted and can be brought back, newest first; absent: from a library that keeps none (the workshop). */
export interface LibraryListing { items: LibraryItem[]; issues: Issue[]; removed?: RemovedItem[] }

/**
 * A thing came into the hand of this player's figurine by somebody else. `from`: the figurine of the player who gave it, when
 * this page holds it; absent: the game master gave it, or nobody this page may know.
 */
export interface ObjectGiven { id: Id; to: Id; from?: Id }

export interface ObjectEvents {
  /** To the pages of the player who got it alone, after the delta that brought it. */
  'object:given'(g: ObjectGiven): void;
}

export interface ObjectRequests {
  'object:set':     { req: { op: ObjectOp };                                         res: { ids: Id[] } };
  'object:lib':     { req: { op: LibOp };                                            res: LibraryListing };
  /** «Созидание»: makes a thing of the catalog; `drops`: the oldest things of the caster that dissolved past the limit. */
  'construct':      { req: ConstructReq;                                             res: { id: Id; price: number } };
  /** The catalog of «Созидание» as players read it: the library items that have a price. */
  /** `list`: the items of that list instead (an ability's `does` `make`); an item without a price costs 0. */
  'construct:list': { req: { list?: Id };                                            res: { items: CatalogItem[] } };
  /** An ability whose `does` is `make` brings a thing out; `price` is what it took off the counter, 0 when free. */
  'make':           { req: MakeReq;                                                  res: { id: Id; price: number } };
  'stash:take':     { req: StashTakeReq;                                             res: { id: Id } };
}
