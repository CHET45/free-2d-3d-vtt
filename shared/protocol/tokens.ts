// Figurines: putting them on the scene, moving them, what each carries over its character.

import type { ConditionSet } from '../conditions.ts';
import type { ActTarget, DeathSaves, Id, PathSeg, TokenAura, TokenPath, TokenState, Vec3 } from '../model.ts';
import type { CounterOp, VitalsSet } from './characters.ts';

export interface TokenAddReq {
  char: Id;
  /** One figurine per point; the client picks the points on the floor. 1..20; a player sends exactly one. */
  at: Vec3[];
  ry?: number;
  /** The surface under every point; absent: a floor. A wall or a ceiling (not a floor by `onFloor`) is the GM's alone. */
  up?: Vec3;
  /** GM only. */
  hidden?: boolean;
  /** GM only; a template gets "<name> <n>" from the server when omitted. */
  label?: string | null;
}
export interface TokenMoveReq {
  id: Id;
  p: Vec3;
  /** Absent: the facing stays. */
  ry?: number;
  /**
   * The normal of the surface at `p`. Absent: the surface stays, except that a player's move to another spot always
   * lands on a floor. A wall or a ceiling (not a floor by `onFloor`) is the GM's alone; +Y is stored as absent.
   */
  up?: Vec3;
  final: boolean;
  /**
   * A move along a way, always final. The server takes the end of the last segment for `p` and its normal for `up`
   * (whatever the request says of them), the facing along the end of the way when `ry` is absent, stamps the start on
   * its clock and keeps the pace within LIMITS.pathSpeed. A player's path takes only `run`, `leap`, `drop`, `ladder`
   * and `climb` and ends on a floor; the GM's any.
   */
  path?: PathReq;
}
/** The way of a move: at most LIMITS.pathSegments segments and LIMITS.pathPoints points; `speed` in metres per second. */
export interface PathReq { segs: PathSeg[]; speed?: number }
export interface TokenPatchReq {
  id: Id;
  /** GM only. */
  hidden?: boolean;
  /** GM only. */
  label?: string | null;
  /** Template tokens only: GM and the character's owner. */
  vitals?: VitalsSet;
  /** Template tokens only: GM and the character's owner. */
  counters?: CounterOp[];
  /** Template tokens only: GM and the character's owner. One condition each, in order, as the sheet op `condition`. */
  conditions?: TokenCondition[];
  /** Template tokens only: GM and the character's owner. Kept at 0 hit points and below only. */
  deathSaves?: DeathSaves;
  /** GM only: the figurine's lasting states from now on, the whole list ([] clears them). */
  states?: TokenState[];
  /** GM only: a new current act, started on the server clock (the same act again starts again); null clears it. */
  act?: ActReq | null;
  /**
   * GM only: one state changed on the list as the server holds it (after `states`, when both come): `n` absent sets it
   * without a number, a number sets it to that, null takes it away. Two quick clicks never undo each other.
   */
  state?: StateReq;
  /** GM only («снять»): takes this lasting effect off the figurine on every screen; one already gone changes nothing. */
  dropEffect?: Id;
  /** GM only: the circle that goes with it; null takes it off. */
  aura?: TokenAura | null;
  /** Whoever may move the figurine: how high it stands over its floor, whole feet (LIMITS.heightFeet); 0: on the floor. */
  height?: number;
  /** GM only: whether the players see the hit points of this figurine, whatever `Policy.showWounds` says. */
  openHp?: boolean;
  /** GM only: the players are told that this figurine has fallen, or no more; without effect while it has hit points left. */
  toldDown?: boolean;
}
/** A figurine that comes along when the table goes to another scene; its character has a player. `label`: the GM's word for it. */
export interface Traveller { char: Id; hidden?: true; label?: string }
/** One lasting state set, renumbered or taken away. */
export interface StateReq { id: string; n?: number | null }
/** An act as the GM asks for it; the server stamps its start. */
export interface ActReq { id: string; target?: ActTarget }

/** One condition of a template's figurine put on or changed (`set`), or taken off (null). */
export interface TokenCondition { id: string; set: ConditionSet | null }

/**
 * Where a figurine stands now; `up` as the token holds it: absent on a floor. `path`: it goes there along this way on
 * the server clock, and every page plays it; a move without one after a path is drawn at once, without a glide.
 */
export interface TokenMove { id: Id; p: Vec3; ry: number; up?: Vec3; path?: TokenPath; final: boolean }

export interface TokenRequests {
  'token:add':      { req: TokenAddReq;                                              res: { ids: Id[] } };
  'token:move':     { req: TokenMoveReq;                                             res: {} };
  'token:patch':    { req: TokenPatchReq;                                            res: { rev: number } };
  'token:remove':   { req: { ids: Id[] };                                            res: { removed: number } };
  /**
   * A figurine goes by the stairs of a 2D map (`place`: the id of the place) to the floor they lead to, onto a free cell
   * at their other end: the GM's any, a player's own when it stands by them. `p`: where it stands now.
   */
  'stairs:go':      { req: { place: string; token: Id };                                res: { p: Vec3 } };
  /**
   * Where the figurines of `Snapshot.party` stand on a scene of code, whose floor only a page knows: a player's page puts
   * his own, near the entrance if the server knows it ('range'), the GM's all of them. The first answer counts; a
   * character that is on the scene by now is left alone. `placed`: how many were put, and nothing of why the rest were not.
   */
  'party:land':     { req: { to: Array<{ char: Id; p: Vec3 }> };                         res: { placed: number } };
}

export interface TokenEvents {
  'token:move'(m: TokenMove): void;
}
