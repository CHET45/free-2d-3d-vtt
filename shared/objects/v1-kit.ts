// For the tests only: a record of version 2 written in the fields of version 1, and read back in them. Nothing
// else speaks the old shape: the file migrates on read (shared/objects/to-v2.ts), the pages get
// the record and its behaviours (shared/view.ts) and the requests carry `traits`. `legacyOf` and `fromLegacy` are
// inverse: fromLegacy(legacyOf(o)) equals o for every record of version 2.

import type {
  Aura, Carrier, Id, Mech, MechState, Motion, ObjectBody, ObjectMade, ObjectMemo, ObjectStop, SceneObject, Traits, Vec3, Wreck,
} from '../model.ts';
import { MECH_TRAITS, mechOf } from './mech.ts';
import { objectToV2 } from './to-v2.ts';
import { hpOf } from './traits/read.ts';
import { originOf } from './legacy.ts';

/**
 * A scene object as version 1 of the file kept it, every behaviour a field of its own. `traits` holds the behaviours that had no field (control, portable, …).
 */
export interface LegacyObject {
  /** A scene piece: the key its scene file gives it. Otherwise newId() of the server. */
  id: Id;
  body: ObjectBody;
  /** The library item it was placed from; null otherwise. GM only. */
  tpl: Id | null;
  /**
   * Pieces: the name, the line for players, `solid` and `walk` the record was made with, which is what the scene
   * file says. While the record says nothing else that a player could see, players are sent nothing about it (7.1).
   * null for every other body. GM only.
   */
  base: { name: string; note: string; solid: boolean; walk: boolean } | null;
  /** 1..LIMITS.objName characters. Players read it. */
  name: string;
  /** What a character plainly sees, at most LIMITS.objNote characters. Players read it. */
  note: string;
  /** GM only, at most LIMITS.notes. */
  gmNotes: string;
  /** The middle of its base, world metres. For a piece: the displacement from where the scene file builds it. */
  p: Vec3;
  /** Radians about +Y, as for a figurine. For a piece: added to how the file builds it, about its pivot. */
  ry: number;
  /** Size factor within LIMITS.objScale; for a piece about its pivot. */
  s: number;
  /** true: players do not get it. */
  hidden: boolean;
  /** Pieces only: taken off the scene for everybody, the record kept. Always false for the others, which are removed instead. */
  gone: boolean;
  /** It stops the figurines of players. */
  solid: boolean;
  /** Figurines stand on its top. */
  walk: boolean;
  /** Within LIMITS.hp. Means nothing while hpMax is 0. */
  hp: number;
  /** 0: the object has no hit points. */
  hpMax: number;
  /** Durability, LIMITS.tough: the weakest single blow that harms it. 0: any blow does. GM only. */
  tough: number;
  /** When an edit of the game master leaves it at 0 hit points, his page breaks it. GM only. */
  shatter: boolean;
  aura: Aura | null;
  /** Not null: it is destroyed. */
  wreck: Wreck | null;
  /** Rounds left of how many, `left` at least 1: a zone whose counter reaches 0 is removed (5.4); null: until removed. */
  rounds: { left: number; of: number } | null;
  /** Display name of the player whose cast left it; '' otherwise. */
  by: string;
  /** The ability whose cast left it; GM only. */
  ability: Id | null;
  /**
   * The cast that left it: the id of the cast, the caster's figurine and that figurine's character. The caps count by
   * `char`, the counter of rounds follows the entry of `token`, and a stopped cast takes back its zone by `id`. null
   * for everything a cast did not leave. GM only.
   */
  cast: { id: Id; token: Id; char: Id | null } | null;
  /** Server clock, ms: from this moment every screen that gets it draws it. */
  since: number;
  /** Absent: the object has no states. For a piece, what its scene file declares. */
  mech?: Mech;
  /** Present exactly with `mech`. */
  state?: MechState;
  /** Absent: no named stops. 2..MOTION.STOPS[1] places the game master sends it to; for a piece, what its scene file declares. */
  stops?: ObjectStop[];
  /** The last timed move, kept after it ends; absent after any other change of `p` or `ry`. `to` equals `p` and `ry`. */
  motion?: Motion;
  /**
   * What carries it (shared/objects/carry.ts): absent, nothing. While carried, `p`/`ry` hold where it stands while its
   * carrier rests, which the server keeps; every page draws it where its carrier is at the moment of the clock.
   */
  carrier?: Carrier;
  /**
   * The thing holds cursed energy: an ability may swap places with it. Set by the GM in «Инструменты» or by a cast
   * that charges it; a remembering thing (`memo`, the Core) holds it by definition. Absent: no. Public.
   */
  cursed?: true;
  memo?: ObjectMemo;
  /**
   * A thing «Созидание» made (shared/objects/traits/jjk/construct.ts): the character whose technique made it, whose owner handles it
   * as his own, and its price in cursed energy, which counts against that character's limit while it exists. Public.
   */
  made?: ObjectMade;
  /** Its behaviours (shared/objects/traits); absent: none. GM only beyond what each behaviour's `view` gives a player. */
  traits?: Traits;
}

/** The behaviours that were fields of version 1, and the grants and marks the migration adds for the old cases. */
const MOVED = new Set<string>(['hp', ...MECH_TRAITS, 'route', 'lasting', 'origin', 'aura', 'jjk.cursed', 'jjk.memo', 'jjk.made']);

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The old shape: every behaviour of version 1 back in its field; `traits` keeps the others (absent when none). */
export function legacyOf(o: SceneObject): LegacyObject {
  const t = o.traits;
  const hp = hpOf(o);
  const origin = originOf(o);
  const l: LegacyObject = {
    id: o.id, body: o.body, tpl: o.tpl, base: o.base, name: o.name, note: o.note, gmNotes: o.gmNotes, p: o.p, ry: o.ry, s: o.s,
    hidden: o.hidden, gone: o.gone, solid: o.solid, walk: o.walk, hp: hp.hp, hpMax: hp.hpMax, tough: hp.tough, shatter: hp.shatter,
    aura: t.aura === undefined ? null : copy(t.aura), wreck: o.wreck, rounds: t.lasting === undefined ? null : { left: t.lasting.left, of: t.lasting.of },
    by: origin.by, ability: origin.ability, cast: origin.cast === null ? null : { ...origin.cast }, since: o.since,
  };
  const m = mechOf(o);
  if (m !== undefined) {
    l.mech = m.mech;
    l.state = { v: m.state.v, from: m.state.from, since: m.state.since };
  }
  if (t.route !== undefined) l.stops = copy(t.route.stops);
  if (o.motion !== undefined) l.motion = o.motion;
  if (o.carrier !== undefined) l.carrier = o.carrier;
  if (t['jjk.cursed'] !== undefined) l.cursed = true;
  if (t['jjk.memo'] !== undefined) l.memo = copy(t['jjk.memo']);
  if (t['jjk.made'] !== undefined) l.made = copy(t['jjk.made']);
  const rest: Traits = {};
  for (const [id, v] of Object.entries(t)) if (!MOVED.has(id)) rest[id] = v;
  if (Object.keys(rest).length > 0) l.traits = rest;
  return l;
}

/**
 * The record of version 2 for the old shape: the migration of the file on a typed record. `grants`: a new record of an
 * old case gets its grants (a file's migration does the same); a round trip keeps the behaviours as they are.
 */
export function fromLegacy(l: LegacyObject, grants = false): SceneObject {
  return objectToV2(l, grants) as SceneObject;
}
