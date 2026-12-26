// The seam between the table and the code that understands looks, models, targets and animations.
// The server, the tools and the GM page reach that code only through one SchemaHooks object.
//
// Contract of every function slot: pure, synchronous, no DOM, no three.js, never throws. A validator returns
// a fresh value with the key order of the input and without injected defaults (`look` is the exception: it
// fills defaults), or null after pushing at least one error. Every issue path starts with `path`.

import { copyJson, isPlainObject } from './checkers.ts';
import { validateLook } from './figure.ts';
import type { FxSpec, JsonObject, TargetSpec } from './foreign.ts';
import type { Issue } from './issue.ts';
import type { Ability, Id, Look, Vec3 } from './model.ts';
import type { CastEvent, CastRequest } from './protocol.ts';

/** `unpacked`: bytes of all its numbers in memory. `images`, `pixels`, `picture` (of one): of the pictures inside, checked where a cap is given. */
export interface GlbCaps { bytes: number; triangles: number; draws: number; unpacked: number; images?: number; pixels?: number; picture?: number }
/** `msg`: Russian, ready to show. */
export type GlbVerdict = { ok: true; triangles: number; draws: number } | { ok: false; msg: string };

/**
 * A figurine as the cast logic sees it. `name`: what players call it (the token's label, else the character's name).
 * `hidden`: the GM hid it from players (flagged, or riding what he hid): a cast of it or at it is his alone, and what it
 * leaves is hidden for good. `fogged`: only the GM's fog drawn by hand hides it from the players the cast goes to; it
 * stays out of their copy as a hidden one does, but makes the cast no GM's and leaves nothing hidden.
 */
/** `lift`: metres it stands over its floor on a flat map (Token.height); the range counts it (`reachFt`). Absent: none. */
export interface CastToken { id: Id; p: Vec3; ry: number; h: number; r: number; hidden: boolean; fogged?: boolean; name: string; lift?: number }
/** A thing of the scene a cast may aim at (TargetSpec.objects): the middle of its bottom in the world, now. */
export interface CastThing { id: Id; p: Vec3; hidden: boolean; cursed: boolean; name: string }

export interface CastInput {
  /** The valid version in memory; when the GM sent an fx, that fx after hooks.fx accepted it. */
  ability: Ability;
  request: CastRequest;
  /** The sender is a GM socket: `dry` is honoured and hidden figurines may be aimed at. */
  gm: boolean;
  /** Display name of the sender, '' for the GM. */
  by: string;
  /** Any figurine of the scene, hidden ones included; null when there is none with that id. */
  token(id: Id): CastToken | null;
  /** A thing of the scene, hidden ones included; null when there is none or its place is not known. Absent: none. */
  thing?(id: Id): CastThing | null;
  /** Server clock, ms. */
  now: number;
  /** Id for the new cast. */
  id: Id;
  /** uint32. */
  seed: number;
}

export interface CastPlan {
  /** As GM sockets get it; players get it without `gm`. */
  event: CastEvent;
  /** 'gm': the caster or the picked figurine is hidden. */
  audience: 'all' | 'gm';
  /** What to write into the caster's token before emitting; null for a dry cast or when nothing changes. */
  commit: { token: Id; p: Vec3 | null; ry: number | null } | null;
}

export interface SchemaHooks {
  /** The whole Look. */
  look(raw: unknown, path: string, out: Issue[]): Look | null;
  /** A whole GLB file at upload and at inbox ingest. */
  glb(data: Uint8Array, caps: GlbCaps): GlbVerdict;
  /** `range` is already validated (a number within LIMITS.range, or null). */
  target(raw: unknown, range: number | null, path: string, out: Issue[]): TargetSpec | null;
  /** Runs only against a valid target. */
  fx(raw: unknown, ability: { target: TargetSpec; range: number | null }, path: string, out: Issue[]): FxSpec | null;
  /** Everything about a cast that needs no socket and no disk. */
  cast(input: CastInput, path: string, out: Issue[]): CastPlan | null;
  /** Text of an ability file. Absent: the generic printer writes it. */
  printAbility?(a: Ability): string;
  /** Version of the block catalogue of this build, 0 while there is none. Sent as Snapshot.fxCatalog. */
  fxCatalog: number;
}

/** Any JSON object, as a deep copy; one error for anything else. English: this stands where the ability validators will. */
function anyObject(raw: unknown, path: string, out: Issue[]): JsonObject | null {
  const copy = isPlainObject(raw) ? copyJson(raw) : undefined;
  if (copy === undefined) {
    out.push({ path, code: 'type', msg: 'expected a JSON object', level: 'error' });
    return null;
  }
  return copy as JsonObject;
}

/**
 * For tests, and for the slots nobody has plugged real code into yet: looks are validated for real, every model
 * is accepted, target and fx may be any JSON object, and no cast is planned.
 */
export const PERMISSIVE_HOOKS: SchemaHooks = {
  look: validateLook,
  glb: () => ({ ok: true, triangles: 0, draws: 0 }),
  target: (raw, _range, path, out) => anyObject(raw, path, out) as TargetSpec | null,
  fx: (raw, _ability, path, out) => anyObject(raw, path, out) as FxSpec | null,
  cast: (_input, path, out) => {
    out.push({ path, code: 'hook', msg: 'casting is not available in this build', level: 'error' });
    return null;
  },
  fxCatalog: 0,
};
