// Casts: what the caster aimed at, and the animation every screen plays.

import type { AreaSpec, FxSpec, TargetSpec } from '../foreign.ts';
import type { AbilityRoll, Id, Vec3 } from '../model.ts';

/** What the caster's client saw when it confirmed. World metres. */
export interface AimData {
  /** Kind token: the picked figurine. Otherwise null. */
  token: Id | null;
  /** Kind point: the ground point. Kind direction: any point in that direction. Otherwise null. */
  point: Vec3 | null;
  /** Figurines the caster saw highlighted inside the area: never the caster, never the picked one. At most LIMITS.castTargets. */
  targets: Id[];
  /** Where the caster lands. Present exactly when target.relocate is 'caster'. */
  dest: Vec3 | null;
  /** Kind token with target.objects: the aimed thing instead of a figurine (then `token` is null). Absent otherwise. */
  object?: Id;
}

/** The saving throw an ability asked for when it was cast, with the DC of the caster's sheet then; no `dc`: the sheet named none. */
export type CastSave = NonNullable<AbilityRoll['save']> & { dc?: number };

export interface CastRequest {
  ability: Id;
  /** The casting figurine. */
  caster: Id;
  aim: AimData;
  /** GM only. Play on every screen without touching the table: the caster is neither turned nor moved. */
  dry?: boolean;
  /** GM only. An unsaved inspector version to play instead of the stored fx. */
  fx?: FxSpec;
  /** How much of its counter an ability with `choice` spends; absent: its least. */
  spend?: number;
}

/** A figurine as the server saw it when the cast was made: feet, facing, height and base radius in metres. */
export interface CastFigure { token: Id; p: Vec3; ry: number; h: number; r: number }

export interface CastEvent {
  id: Id;
  /** Server clock, ms: fx time zero, LIMITS.castLeadMs after the request. */
  at: number;
  /** Length of the animation in seconds for this number of targets. */
  dur: number;
  /** uint32, the same on every screen. */
  seed: number;
  /** Display name of the caster's player; '' when the GM cast it. */
  by: string;
  /** The ability's name and icon. `icon.color` is also what $main means when the fx palette does not define it. */
  name: string;
  icon: { glyph: string; color: string };
  /** What was aimed and the aimed shape, as the timeline compiler and the blocks need them. */
  kind: TargetSpec['kind'];
  area: AreaSpec | null;
  /** The caster before the cast. */
  caster: CastFigure;
  /** Kind token: the picked figurine first. Then the figurines inside the area, nearest to its origin first. Only figurines players may see; their number fixes the timing. */
  targets: CastFigure[];
  /** True when targets[0] is the picked figurine. */
  picked: boolean;
  /** The aimed point: the picked figurine's feet, the ground point, the far end of a cone or line, the caster's feet for kind self. */
  point: Vec3;
  /** Facing the caster takes for the cast, radians; null when the aim gives no direction. */
  face: number | null;
  /**
   * Where the caster goes when the ability relocates it; else null. A cast that touches the GM's fog drawn by hand (its
   * caster, a figurine of it, `point` or `move.to` closed) goes whole to the GM and the owners of its figurines alone.
   */
  move: { from: Vec3; to: Vec3 } | null;
  /** True: the server wrote `face` and `move.to` into the caster's token. False: a dry preview, the table is untouched. */
  committed: boolean;
  /** Block notes removed, {name} and {caster} replaced. */
  fx: FxSpec;
  /** GM sockets only. */
  gm?: {
    ability: Id;
    audience: 'all' | 'gm';
    /** Feet beyond the range; null when inside it or when the ability has none. */
    over: number | null;
    /** The range it is beyond, feet; only with `over`. */
    range?: number;
    /** Area targets that players do not see: they react on GM screens without shifting the timing. */
    hidden: CastFigure[];
  };
}

export interface CastRequests {
  'cast':           { req: CastRequest;                                              res: { id: Id; at: number; audience: 'all' | 'gm' } };
  'cast:stop':      { req: { id: Id | null };                                        res: {} };
  /**
   * GM only: the saving throws the cast of journal line `id` asked of these targets (`JournalCast.gm.save`). A character
   * whose player is at the table and sees the figurine is asked for (`asked`), for the others the table rolls at once, unseen by
   * players; `own`: it rolls for all of these, also for one whose player was asked and has not rolled. What a target
   * has rolled stands. The results come with the line (`journal:line`). `asked`: how many were asked now; `left`: those
   * who were not, since too many requests for a roll are open.
   */
  'cast:saves':     { req: { id: string; tokens: Id[]; own?: true };                 res: { asked: number; left: Id[] } };
}

export interface CastEvents {
  cast(c: CastEvent): void;
  /** null: every cast. */
  'cast:stop'(id: Id | null): void;
}
