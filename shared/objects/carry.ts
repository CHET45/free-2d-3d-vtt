// Carrying: an object or a figurine rides on a carrier (an object, or a figurine's hand) at an offset in the carrier's
// own frame. The record keeps where it stands while its carrier rests, which the server keeps true after every change
// (`settle`); a page draws it where its carrier is at the moment of the shared clock (`objectPoseAt`, `tokenPoseAt`),
// so a passenger rides a timed move exactly as its carrier plays it. The passengers of a walkable object are decided
// by the server when its move starts (`board`): the figurines and things standing on its top then. Pure: no three, no
// DOM, no Node.
//
// Bases. A record's own frame starts at its base moved by `p`: a piece's pivot as the scene builds it, 0 for a drawn
// shape and a zone (whose `p` is already the world). The server reads bases from the sight
// geometry's frames (`shared/sight/occluders.ts`), a page from its own build; without them a piece can be neither
// carried nor carry, and what already rides is left as it is.

import type { Carrier, Id, ObjectsFile, Pose, SceneObject, Token, TokenPath, TokenPlace, Vec3 } from '../model.ts';
import { pathRuns, placeOnPath } from '../path.ts';
import { frameOf } from '../sight/occluders.ts';
import type { FrameSource } from '../sight/occluders.ts';
import { onFloor, surfaceFrame } from '../surface.ts';
import { carriedPose, frameOfPose, motionRuns, offsetOn, onCarrier, onGrid, poseAt, restOf, retarget, samePose, turnY } from './motion.ts';
import type { Frame } from './motion.ts';

export const CARRY = {
  /** Carriers in one chain: a thing on a crate on a platform is two. */
  DEPTH: 4,
  /** Records one carrier holds by the GM's hand (`carry`): the cap bounds hand-made carrying, not boarding. */
  CHILDREN: 16,
  /** Metres above the top of a walkable thing the feet (or the bottom) of what stands on it may be. */
  REACH: 0.3,
  /**
   * Metres below the top they may be: a little, for a top drawn a hair higher than the floor it is set on; no more,
   * or what stands on the floor beside a low platform, inside its outline, would board it.
   */
  BELOW: 0.05,
  /** Metres a stander may stand past the edge of the top. */
  EDGE: 0.02,
} as const;

/** Where a figurine holds what it carries, from its feet: metres to its right, up along its normal, forward. */
export const HAND = { side: 0.25, up: 1.0, forward: 0.2 } as const;

/**
 * The frame a figurine carries things in: its hand point, turned as the figurine faces. A plain figurine has no hand of
 * its own, so this is a fixed point by the feet; a rig may replace it with the rig's hand for a figurine whose look is a rig.
 */
export function handPoint(t: { p: Readonly<Vec3>; ry: number; up?: Readonly<Vec3> }): Frame {
  const { up, forward } = surfaceFrame(t.up, t.ry);
  // right = forward × up: a figurine facing +Z on a floor holds its right hand towards −X
  const right: Vec3 = [forward[1] * up[2] - forward[2] * up[1], forward[2] * up[0] - forward[0] * up[2], forward[0] * up[1] - forward[1] * up[0]];
  const o: Vec3 = [0, 1, 2].map((i) => t.p[i] + right[i] * HAND.side + up[i] * HAND.up + forward[i] * HAND.forward) as Vec3;
  return { o, ry: t.ry };
}

// ── Bases ────────────────────────────────────────────────────────────────────

/** Where the own frames of the scene's pieces start: the scene's origin and each thing's pivot by key. */
export interface Bases { origin: Readonly<Vec3> | null; pivot(key: Id): Readonly<Vec3> | null }

/** The bases of the sight geometry's frames; null without geometry. */
export function basesOf(src: FrameSource | null): Bases | null {
  if (src === null) return null;
  return { origin: src.origin, pivot: (key) => src.frames.get(key)?.origin ?? null };
}

/** Where the own frame of the record starts before its `p`; null for a piece whose base is not known. */
export function baseOf(o: Pick<SceneObject, 'id' | 'body'>, b: Bases | null): Vec3 | null {
  const body = o.body;
  if (body.kind === 'shape' || body.kind === 'zone') return [0, 0, 0];
  const p = b?.pivot(o.id) ?? null;
  return p === null ? null : [p[0], p[1], p[2]];
}

// ── Where a carried record stands ────────────────────────────────────────────

type CarriedObject = Pick<SceneObject, 'id' | 'body' | 'p' | 'ry' | 'motion' | 'carrier'>;
type CarriedToken = { p: Vec3; ry: number; up?: Vec3; carrier?: Carrier; path?: TokenPath };
/** A figurine where it stands: its feet, its facing and its surface. */
export interface Feet { o: Vec3; ry: number; up?: Vec3 }

/** What the resolution reads: the records by id and the bases; a page adds where it draws a figurine now. */
export interface CarryRead {
  object(id: Id): CarriedObject | undefined;
  token(id: Id): CarriedToken | undefined;
  bases: Bases | null;
  /** A page: where a figurine that rides on nothing is drawn now (a glide, a drag); absent or null: its record. */
  shown?(id: Id): { p: Vec3; ry: number; up?: Vec3 } | null;
  /** A page only: where a figurine's own animated hand is drawn (a rig's), which a thing in its hand follows; null: the fixed hand. */
  hand?(id: Id): Vec3 | null;
  /**
   * A page only: the heading a figurine's flat picture faces now (a standee turns to the camera); null for a figure in
   * the round. Its hand turns with the picture, and what it holds points away from the body, out of the picture's side.
   */
  card?(id: Id): number | null;
}

/** A reader over a file of objects and a list of figurines. */
export function readerOf(f: Pick<ObjectsFile, 'objects'>, tokens: Iterable<CarriedToken & { id: Id }>, bases: Bases | null): CarryRead {
  const objects = new Map(f.objects.map((o) => [o.id, o]));
  const figures = new Map<Id, CarriedToken>();
  for (const t of tokens) figures.set(t.id, t);
  return { object: (id) => objects.get(id), token: (id) => figures.get(id), bases };
}

/** The frame of the object `id` at the server moment `now` (Infinity: at rest), through its carriers; null when unknown. */
export function objectFrame(r: CarryRead, id: Id, now: number, depth = 0): Frame | null {
  const o = r.object(id);
  if (o === undefined || depth > CARRY.DEPTH) return null;
  const base = baseOf(o, r.bases);
  if (base === null) return null;
  // a move of its own (a throw into a hand, the way back of an undo) goes through the world; the carrier takes it after
  if (o.carrier === undefined || motionRuns(o.motion, now)) return frameOfPose(poseAt(o, now), base);
  const c = carrierFrame(r, o.carrier, now, depth + 1);
  return c === null ? null : onCarrier(c, o.carrier.offset, o.carrier.ry);
}

/** Where the figurine `id` stands at `now`, through its carrier; null when unknown. */
export function tokenFeet(r: CarryRead, id: Id, now: number, depth = 0): Feet | null {
  const t = r.token(id);
  if (t === undefined || depth > CARRY.DEPTH) return null;
  if (t.carrier === undefined) {
    // a page draws the figurine itself; the server reads a path that runs where it has the figurine at `now`
    const walk = t.path !== undefined && Number.isFinite(now) && pathRuns(t.path, now)
      ? placeOnPath(t.path, now, t.ry, t.up === undefined ? { ry: t.ry } : { ry: t.ry, up: t.up })
      : null;
    const at = r.shown?.(id) ?? (walk === null ? t : { p: walk.p, ry: walk.ry, up: onFloor(walk.up) ? undefined : walk.up });
    const feet: Feet = { o: [at.p[0], at.p[1], at.p[2]], ry: at.ry };
    if (at.up !== undefined) feet.up = [at.up[0], at.up[1], at.up[2]];
    return feet;
  }
  const c = carrierFrame(r, t.carrier, now, depth + 1);
  if (c === null) return null;
  const f = onCarrier(c, t.carrier.offset, t.carrier.ry);
  const feet: Feet = { o: f.o, ry: f.ry };
  if (t.up !== undefined) feet.up = t.up;
  return feet;
}

/** The frame things sit in on a carrier at `now`: an object's own frame, a figurine's hand. */
export function carrierFrame(r: CarryRead, c: Pick<Carrier, 'kind' | 'id'>, now: number, depth = 0): Frame | null {
  if (c.kind === 'object') return objectFrame(r, c.id, now, depth);
  const feet = tokenFeet(r, c.id, now, depth);
  if (feet === null) return null;
  const card = r.card?.(c.id) ?? null;
  const f = handPoint({ p: feet.o, ry: card ?? feet.ry, up: feet.up });
  // things are built along their +X (a barrel, a blade): in a picture's hand that points out of its side, not into it
  const ry = card === null ? f.ry : card + Math.PI;
  const own = r.hand?.(c.id) ?? null;
  return { o: own === null ? f.o : [own[0], own[1], own[2]], ry };
}

/** The pose of an object at `now` in the form its record keeps, carried or not; null when its carrier cannot be placed. */
export function objectPoseAt(r: CarryRead, o: CarriedObject, now: number): Pose | null {
  if (o.carrier === undefined || motionRuns(o.motion, now)) return poseAt(o, now);
  const base = baseOf(o, r.bases);
  const c = carrierFrame(r, o.carrier, now, 1);
  if (base === null || c === null) return null;
  return carriedPose(c, o.carrier, base);
}

/** Where a carried figurine stands at `now` (its feet and facing); null when its carrier cannot be placed. */
export function tokenPoseAt(r: CarryRead, t: CarriedToken, now: number): Pose | null {
  if (t.carrier === undefined) return { p: [t.p[0], t.p[1], t.p[2]], ry: t.ry };
  const c = carrierFrame(r, t.carrier, now, 1);
  if (c === null) return null;
  return carriedPose(c, t.carrier, [0, 0, 0]);
}

/** The carriers above a record, nearest first, up to CARRY.DEPTH + 1 of them (a loop shows as a repeat). */
export function chainOf(r: CarryRead, c: Carrier | undefined): Array<Pick<Carrier, 'kind' | 'id'>> {
  const out: Array<Pick<Carrier, 'kind' | 'id'>> = [];
  let at = c;
  while (at !== undefined && out.length <= CARRY.DEPTH) {
    out.push({ kind: at.kind, id: at.id });
    at = at.kind === 'object' ? r.object(at.id)?.carrier : r.token(at.id)?.carrier;
  }
  return out;
}

/** Whether a carrier above the record has a timed move that runs, or waits for its moment, at `now`. */
export function carrierMoves(r: CarryRead, c: Carrier | undefined, now: number): boolean {
  return chainOf(r, c).some((x) => x.kind === 'object' && motionRuns(r.object(x.id)?.motion, now));
}

// ── What stands on a top ─────────────────────────────────────────────────────

type Box = { origin: Readonly<Vec3>; min: Readonly<Vec3>; max: Readonly<Vec3> };

/** The middle of the bottom of a thing's own box as it stands at `pose`, scaled by `s`: where it stands on something. */
export function bottomOf(box: Box, pose: Pose, s: number): Vec3 {
  const local: Vec3 = [s * (box.min[0] + box.max[0]) / 2, s * box.min[1], s * (box.min[2] + box.max[2]) / 2];
  const d = turnY(local, pose.ry);
  return [box.origin[0] + pose.p[0] + d[0], box.origin[1] + pose.p[1] + d[1], box.origin[2] + pose.p[2] + d[2]];
}

/** The pose (in the form its record keeps) that puts the middle of the bottom of a thing's box, scaled by `s`, on the point `q`. */
export function groundPose(box: Box, s: number, q: Readonly<Vec3>, ry: number): Pose {
  const local: Vec3 = [(s * (box.min[0] + box.max[0])) / 2, s * box.min[1], (s * (box.min[2] + box.max[2])) / 2];
  const d = turnY(local, ry);
  return onGrid({ p: [q[0] - box.origin[0] - d[0], q[1] - box.origin[1] - d[1], q[2] - box.origin[2] - d[2]], ry });
}

/** Whether the point `q` stands on the top of a thing whose own box stands at `pose`: within its outline, at its height. */
export function onTop(box: Box, pose: Pose, s: number, q: Readonly<Vec3>): boolean {
  const o: Vec3 = [box.origin[0] + pose.p[0], box.origin[1] + pose.p[1], box.origin[2] + pose.p[2]];
  const dy = q[1] - (o[1] + s * box.max[1]);
  if (dy > CARRY.REACH || dy < -CARRY.BELOW) return false;
  const d = turnY([q[0] - o[0], 0, q[2] - o[2]], -pose.ry);
  const e = CARRY.EDGE;
  return d[0] >= s * box.min[0] - e && d[0] <= s * box.max[0] + e && d[2] >= s * box.min[2] - e && d[2] <= s * box.max[2] + e;
}

/**
 * The figurines standing on the top of `o` at `now`, riding on it or not: on a floor, their feet within its top as
 * `onTop` judges by its own box. Requirement 2 (the table shows how many stand on a support). Empty for a thing whose
 * box is not known, a destroyed one and one whose top does not walk.
 */
/**
 * The box whose top carries passengers: a scene piece's declared deck (`support` of its frame), else its own box. One
 * definition for boarding on the server, the GM's count and the pages.
 */
export function deckOf(o: Pick<SceneObject, 'id' | 'body'>, src: FrameSource): Box | null {
  const box = frameOf(o as SceneObject, src);
  if (box === null) return null;
  const sup = o.body.kind === 'piece' ? src.frames.get(o.id)?.support : undefined;
  return sup === undefined ? box : { origin: box.origin, min: sup.min, max: sup.max };
}

export function figuresOn(
  o: CarriedObject & Pick<SceneObject, 's' | 'walk' | 'wreck' | 'gone'>, src: FrameSource, r: CarryRead, tokens: Iterable<{ id: Id; up?: Vec3 }>, now: number,
): Id[] {
  const box = o.body.kind === 'zone' || !o.walk || o.wreck !== null || o.gone ? null : deckOf(o as SceneObject, src);
  const pose = box === null ? null : objectPoseAt(r, o, now);
  if (box === null || pose === null) return [];
  const out: Id[] = [];
  for (const t of tokens) {
    if (!onFloor(t.up)) continue;
    const feet = tokenFeet(r, t.id, now);
    if (feet !== null && onTop(box, pose, o.s, feet.o)) out.push(t.id);
  }
  return out;
}

/** Whether `child` is a carrier above `of` (or `of` itself): carrying it there would close a loop. */
export function wouldLoop(r: CarryRead, child: Pick<Carrier, 'kind' | 'id'>, carrier: Pick<Carrier, 'kind' | 'id'>): boolean {
  if (child.kind === carrier.kind && child.id === carrier.id) return true;
  const above = carrier.kind === 'object' ? r.object(carrier.id)?.carrier : r.token(carrier.id)?.carrier;
  return chainOf(r, above).some((x) => x.kind === child.kind && x.id === child.id);
}

/** How many records the carrier holds. */
export function childrenOf(f: Pick<ObjectsFile, 'objects'>, tokens: Iterable<{ carrier?: Carrier }>, c: Pick<Carrier, 'kind' | 'id'>): number {
  let n = 0;
  const holds = (x: Carrier | undefined) => x !== undefined && x.kind === c.kind && x.id === c.id;
  for (const o of f.objects) if (holds(o.carrier)) n++;
  for (const t of tokens) if (holds(t.carrier)) n++;
  return n;
}

const placeOf = (t: CarriedToken, pose: Pose, carrier?: Carrier): TokenPlace => {
  const place: TokenPlace = { p: [pose.p[0], pose.p[1], pose.p[2]], ry: pose.ry };
  if (t.up !== undefined) place.up = [t.up[0], t.up[1], t.up[2]];
  if (carrier !== undefined) place.carrier = copyCarrier(carrier);
  return place;
};

export const copyCarrier = (c: Carrier): Carrier => {
  const out: Carrier = { kind: c.kind, id: c.id, offset: [c.offset[0], c.offset[1], c.offset[2]], ry: c.ry };
  if (c.ride === true) out.ride = true;
  return out;
};

const holds = (x: Carrier | undefined, c: Pick<Carrier, 'kind' | 'id'>): boolean => x !== undefined && x.kind === c.kind && x.id === c.id;

/** How many carriers hang below `c` at most: 0 for one that carries nothing. Bounded by CARRY.DEPTH + 2. */
export function heightBelow(f: Pick<ObjectsFile, 'objects'>, tokens: Iterable<{ id: Id; carrier?: Carrier }>, c: Pick<Carrier, 'kind' | 'id'>, depth = 0): number {
  if (depth > CARRY.DEPTH + 1) return 1;
  const list = [...tokens];
  let h = 0;
  for (const o of f.objects) if (holds(o.carrier, c)) h = Math.max(h, 1 + heightBelow(f, list, { kind: 'object', id: o.id }, depth + 1));
  for (const t of list) if (holds(t.carrier, c)) h = Math.max(h, 1 + heightBelow(f, list, { kind: 'token', id: t.id }, depth + 1));
  return h;
}

/**
 * What hangs below the objects `ids`, through every chain: the objects and the figurines a break or a removal of them
 * sets down, which its journal step keeps so that its undo puts them back.
 */
export function descendantsOf(f: Pick<ObjectsFile, 'objects'>, tokens: readonly Token[], ids: readonly Id[]): { objects: Id[]; tokens: Array<{ id: Id; was: TokenPlace }> } {
  const objects: Id[] = [];
  const figures: Array<{ id: Id; was: TokenPlace }> = [];
  const seen = new Set<Id>(ids);
  let front: Array<Pick<Carrier, 'kind' | 'id'>> = ids.map((id) => ({ kind: 'object', id }));
  for (let depth = 0; front.length > 0 && depth <= CARRY.DEPTH; depth++) {
    const next: Array<Pick<Carrier, 'kind' | 'id'>> = [];
    for (const c of front) {
      for (const o of f.objects) {
        if (!holds(o.carrier, c) || seen.has(o.id)) continue;
        seen.add(o.id);
        objects.push(o.id);
        next.push({ kind: 'object', id: o.id });
      }
      for (const t of tokens) {
        if (!holds(t.carrier, c) || figures.some((x) => x.id === t.id)) continue;
        figures.push({ id: t.id, was: tokenPlace(t) });
        next.push({ kind: 'token', id: t.id });
      }
    }
    front = next;
  }
  return { objects, tokens: figures };
}

/** Where a figurine stands, as an undo step keeps it. */
export function tokenPlace(t: CarriedToken): TokenPlace {
  return placeOf(t, { p: t.p, ry: t.ry }, t.carrier);
}

/** The record without its carrier, standing at `pose`, its timed move over. */
function freed(o: SceneObject, pose: Pose): SceneObject {
  const { carrier: _c, motion: _m, ...rest } = o;
  return { ...rest, p: pose.p, ry: pose.ry };
}

/** The record sitting on `carrier` at `pose`; a timed move of its own is over. */
function seated(o: SceneObject, carrier: Carrier, pose: Pose): SceneObject {
  const { motion: _m, ...rest } = o;
  return { ...rest, p: pose.p, ry: pose.ry, carrier: copyCarrier(carrier) };
}

/** A record's pose on the grid, sitting at `link` on a carrier standing in `frame`, its own frame starting at `base`. */
function poseOn(frame: Frame, link: { offset: Vec3; ry: number }, base: Readonly<Vec3>): Pose {
  return onGrid(carriedPose(frame, link, base));
}

// ── Boarding: the passengers of a move ───────────────────────────────────────

export interface Boarding {
  /**
   * The file as the journal keeps it: every passenger already sitting on the carrier where it stood on it while the
   * carrier rested before this move, so that an undo, which plays the carrier back, carries them back with it.
   */
  remembered: ObjectsFile;
  /** The objects the step journals: the passengers and the records that leave the carrier. */
  ids: Id[];
  /** The figurines the step journals, as `remembered` holds them. */
  tokensWas: Array<{ id: Id; was: TokenPlace }>;
  /** Puts the passengers where the carrier's end pose has them and frees the records that leave it. */
  apply(f: ObjectsFile): ObjectsFile;
  /** The figurines' places after the move. */
  tokens: Array<{ id: Id; place: TokenPlace }>;
  /** The figurines that ride. */
  riders: Id[];
}

/**
 * The passengers of the object `id`, whose timed move starts at `at` and ends at `to`: every figurine on a floor and
 * every thing (not a zone, not destroyed, not put on a carrier by the GM) that stands on its top at `at`, as `onTop`
 * judges by its own box from the sight frames; they ride (`ride: true`). A rider of it that stands there no more is
 * set down where it is at `at`. What the GM put on it (`carry`) goes with it whatever it is and wherever it hangs. A
 * boarder whose chain would grow past CARRY.DEPTH stays. null when the object's box is not known (no sight geometry,
 * or not a thing of the build): nothing boards, and `settle` keeps what it carries with it.
 */
export function board(f: ObjectsFile, tokens: readonly Token[], id: Id, at: number, to: Pose, src: FrameSource): Boarding | null {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined) return null;
  const box = deckOf(o, src);
  if (box === null) return null;
  const r = readerOf(f, tokens, basesOf(src));
  const now = poseAt(o, at);
  const frameNow = frameOfPose(now, box.origin);
  const frameRest = frameOfPose(restOf(o), box.origin);
  const frameEnd = frameOfPose(to, box.origin);
  const walks = o.walk && o.wreck === null && !o.gone;
  const self: Pick<Carrier, 'kind' | 'id'> = { kind: 'object', id };
  const rodeHere = (c: Carrier | undefined) => c !== undefined && c.kind === 'object' && c.id === id;
  /** A link the GM made by hand: the record stays with its carrier, and no top boards it. */
  const byHand = (c: Carrier | undefined) => c !== undefined && c.ride !== true;
  // a boarder hangs below the mover's own chain; a chain that would grow past the cap leaves it standing
  const above = chainOf(r, o.carrier).length;
  const fits = (c: Pick<Carrier, 'kind' | 'id'>) => above + 1 + heightBelow(f, tokens, c) <= CARRY.DEPTH;
  const bases = basesOf(src);

  const remembered = new Map<Id, SceneObject>();
  const after = new Map<Id, SceneObject>();
  const ids: Id[] = [];
  for (const x of f.objects) {
    if (x.id === id) continue;
    if (rodeHere(x.carrier) && byHand(x.carrier) && x.carrier !== undefined) {
      // put there by the GM: it goes with the mover, rest and end alike
      const base = baseOf(x, bases);
      if (base !== null) {
        remembered.set(x.id, seated(x, x.carrier, poseOn(frameRest, x.carrier, base)));
        after.set(x.id, seated(x, x.carrier, poseOn(frameEnd, x.carrier, base)));
        ids.push(x.id);
      }
      continue;
    }
    const xbox = x.body.kind === 'zone' ? null : frameOf(x, src);
    const pose = objectPoseAt(r, x, at);
    const stands = walks && xbox !== null && pose !== null && x.wreck === null && !x.gone && !byHand(x.carrier)
      && !wouldLoop(r, { kind: 'object', id: x.id }, self) && fits({ kind: 'object', id: x.id })
      && onTop(box, now, o.s, bottomOf(xbox, pose, x.s));
    if (stands && xbox !== null && pose !== null) {
      const link: Carrier = { kind: 'object', id, ...offsetOn(frameNow, frameOfPose(pose, xbox.origin)), ride: true };
      remembered.set(x.id, seated(x, link, poseOn(frameRest, link, xbox.origin)));
      after.set(x.id, seated(x, link, poseOn(frameEnd, link, xbox.origin)));
      ids.push(x.id);
    } else if (rodeHere(x.carrier) && pose !== null) {
      after.set(x.id, freed(x, onGrid(pose)));
      ids.push(x.id);
    }
  }
  const tokensWas: Boarding['tokensWas'] = [];
  const placed: Boarding['tokens'] = [];
  const riders: Id[] = [];
  for (const t of tokens) {
    if (rodeHere(t.carrier) && byHand(t.carrier) && t.carrier !== undefined) {
      tokensWas.push({ id: t.id, was: placeOf(t, poseOn(frameRest, t.carrier, [0, 0, 0]), t.carrier) });
      placed.push({ id: t.id, place: placeOf(t, poseOn(frameEnd, t.carrier, [0, 0, 0]), t.carrier) });
      continue;
    }
    const feet = tokenFeet(r, t.id, at);
    if (feet === null) continue;
    if (walks && !byHand(t.carrier) && onFloor(t.up) && fits({ kind: 'token', id: t.id }) && onTop(box, now, o.s, feet.o)) {
      const link: Carrier = { kind: 'object', id, ...offsetOn(frameNow, { o: feet.o, ry: feet.ry }), ride: true };
      tokensWas.push({ id: t.id, was: placeOf(t, poseOn(frameRest, link, [0, 0, 0]), link) });
      placed.push({ id: t.id, place: placeOf(t, poseOn(frameEnd, link, [0, 0, 0]), link) });
      riders.push(t.id);
    } else if (rodeHere(t.carrier)) {
      tokensWas.push({ id: t.id, was: tokenPlace(t) });
      placed.push({ id: t.id, place: placeOf(t, onGrid({ p: feet.o, ry: feet.ry })) });
    }
  }
  const swap = (file: ObjectsFile, by: Map<Id, SceneObject>): ObjectsFile =>
    by.size === 0 ? file : { ...file, objects: file.objects.map((x) => by.get(x.id) ?? x) };
  return { remembered: swap(f, remembered), ids, tokensWas, apply: (file) => swap(file, after), tokens: placed, riders };
}

// ── Settling: what rides stands where its carrier rests ──────────────────────

/** Whether the carrier is there to carry: an object neither removed, gone nor destroyed; a figurine on the scene. */
function carries(r: CarryRead, c: Carrier, live: (id: Id) => boolean): boolean {
  if (c.kind === 'token') return r.token(c.id) !== undefined;
  const o = r.object(c.id);
  return o !== undefined && live(c.id);
}

/** What `settle` needs to keep a flight going: the server moment, and the own box of a record (to land on the ground). */
export interface SettleAt { now?: number; box?: (o: SceneObject) => Box | null }

/**
 * Where the record rests on its carrier at the server moment `at` (Infinity: when the carrier rests), whatever its own
 * move; null when the chain cannot be placed.
 */
function restOn(r: CarryRead, o: CarriedObject & { carrier: Carrier }, at: number): Pose | null {
  const base = baseOf(o, r.bases);
  const c = carrierFrame(r, o.carrier, at, 1);
  return base === null || c === null ? null : carriedPose(c, o.carrier, base);
}

/**
 * A record flying into the hand of a figurine that is gone: the flight goes on, from where it is at `now`, to the ground
 * below the end of its arc (the hand point's foot, a floor under it), landing when it would have. null when its box or
 * base is not known, or it does not fly into a hand.
 */
function fallen(o: SceneObject, now: number, bases: Bases | null, at: SettleAt): SceneObject | null {
  const m = o.motion;
  const c = o.carrier;
  if (m === undefined || c === undefined || c.kind !== 'token' || !motionRuns(m, now)) return null;
  const base = baseOf(o, bases);
  const box = at.box?.(o) ?? null;
  if (base === null || box === null) return null;
  // the hand the arc ended in: the record's frame at the end, less its offset in the hand
  const d = turnY(c.offset, m.to.ry - c.ry);
  const hand: Vec3 = [base[0] + m.to.p[0] - d[0], base[1] + m.to.p[1] - d[1], base[2] + m.to.p[2] - d[2]];
  const g = groundPose(box, o.s, [hand[0], hand[1] - HAND.up, hand[2]], m.to.ry);
  const { carrier: _c, ...rest } = o;
  return { ...rest, p: g.p, ry: g.ry, motion: retarget(o, m, g, now) };
}

/**
 * Every carried record put where its carrier rests, through the whole chain: the invariant the server keeps after every
 * change of the objects and every move of a figurine. A record whose carrier is gone (removed, taken off the scene,
 * destroyed), or that would sit in a loop, is set down where it stands. A record whose chain has a piece of unknown base
 * is left as it is. Returns the same file when nothing changed, and the figurines whose place changed.
 *
 * With `at.now`, a record whose own flight still runs (a throw into a hand) is aimed at where its carrier holds it when
 * the flight lands: a catcher who moved, or walks a path, gets the flight re-aimed from where it is (`retarget`); one
 * who is gone lets it land on the ground below the end of its arc.
 */
export function settle(f: ObjectsFile, tokens: readonly Token[], bases: Bases | null, at: SettleAt = {}): { file: ObjectsFile; tokens: Array<{ id: Id; place: TokenPlace }> } {
  const now = at.now;
  const carried = f.objects.some((o) => o.carrier !== undefined) || tokens.some((t) => t.carrier !== undefined);
  if (!carried) return { file: f, tokens: [] };
  const byId = new Map(f.objects.map((o) => [o.id, o]));
  const live = (id: Id) => {
    const o = byId.get(id);
    return o !== undefined && !o.gone && o.wreck === null;
  };
  // first the links that cannot hold, so that the poses below read the chains as they will stand
  const before = readerOf(f, tokens, bases);
  const objects: SceneObject[] = f.objects.map((o) => {
    if (o.carrier === undefined) return o;
    const r = before;
    if (!carries(r, o.carrier, live) || wouldLoop(r, { kind: 'object', id: o.id }, o.carrier)) {
      const fell = now === undefined ? null : fallen(o, now, bases, at);
      if (fell !== null) return fell;
      const { carrier: _c, ...rest } = o;
      return rest;
    }
    return o;
  });
  const freedTokens = new Set<Id>();
  const mid = readerOf({ objects }, tokens, bases);
  const figures: Token[] = tokens.map((t) => {
    if (t.carrier === undefined) return t;
    const r = mid;
    if (!carries(r, t.carrier, live) || wouldLoop(r, { kind: 'token', id: t.id }, t.carrier)) {
      freedTokens.add(t.id);
      const { carrier: _c, ...rest } = t;
      return rest;
    }
    return t;
  });
  const r = readerOf({ objects }, figures, bases);
  let changed = objects.some((o, i) => o !== f.objects[i]);
  const next = objects.map((o) => {
    if (o.carrier === undefined) return o;
    const m = o.motion;
    if (m !== undefined && now !== undefined && motionRuns(m, now)) {
      // its own flight: aimed at the hand as it will be when the flight lands
      const end = restOn(r, o as CarriedObject & { carrier: Carrier }, m.t0 + m.dur);
      if (end === null) return o;
      const g = onGrid(end);
      if (samePose(g, m.to) && samePose(g, restOf(o))) return o;
      changed = true;
      return { ...o, p: g.p, ry: g.ry, motion: retarget(o, m, g, now) };
    }
    const pose = objectPoseAt(r, o, Infinity);
    if (pose === null) return o;
    const g = onGrid(pose);
    if (g.p[0] === o.p[0] && g.p[1] === o.p[1] && g.p[2] === o.p[2] && g.ry === o.ry) return o;
    changed = true;
    const { motion: _m, ...rest } = o;
    return { ...rest, p: g.p, ry: g.ry };
  });
  const moved: Array<{ id: Id; place: TokenPlace }> = [];
  figures.forEach((t, i) => {
    const was = tokens[i];
    if (t.carrier === undefined) {
      if (freedTokens.has(t.id)) moved.push({ id: t.id, place: tokenPlace(t) });
      return;
    }
    const pose = tokenPoseAt(r, t, Infinity);
    if (pose === null) return;
    const g = onGrid(pose);
    if (g.p[0] === was.p[0] && g.p[1] === was.p[1] && g.p[2] === was.p[2] && g.ry === was.ry) return;
    moved.push({ id: t.id, place: placeOf(t, g, t.carrier) });
  });
  return { file: changed ? { ...f, objects: next } : f, tokens: moved };
}

/**
 * The object `id` taken off its carrier where it stands at `at`; the same file when it rides on nothing, null when its
 * carrier cannot be placed (a piece of unknown base in the chain).
 */
export function setDown(f: ObjectsFile, tokens: readonly Token[], id: Id, at: number, bases: Bases | null): ObjectsFile | null {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined || o.carrier === undefined) return f;
  const pose = objectPoseAt(readerOf(f, tokens, bases), o, at);
  if (pose === null) return null;
  return { ...f, objects: f.objects.map((x) => (x.id === id ? freed(o, onGrid(pose)) : x)) };
}

/**
 * The object `id` put on `carrier`: at `offset`/`ry` when given, else where it stands now. null when a base in either
 * chain is not known.
 */
export function seat(f: ObjectsFile, tokens: readonly Token[], id: Id, carrier: Pick<Carrier, 'kind' | 'id'>, at: number, bases: Bases | null, place?: { offset?: Vec3; ry?: number }): ObjectsFile | null {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined) return null;
  const r = readerOf(f, tokens, bases);
  const base = baseOf(o, bases);
  const frameNow = carrierFrame(r, carrier, at);
  const frameRest = carrierFrame(r, carrier, Infinity);
  const pose = objectPoseAt(r, o, at);
  if (base === null || frameNow === null || frameRest === null || pose === null) return null;
  const kept = offsetOn(frameNow, frameOfPose(pose, base));
  const link: Carrier = {
    kind: carrier.kind, id: carrier.id,
    offset: place?.offset ? [place.offset[0], place.offset[1], place.offset[2]] : kept.offset,
    ry: place?.ry ?? kept.ry,
  };
  return { ...f, objects: f.objects.map((x) => (x.id === id ? seated(o, link, poseOn(frameRest, link, base)) : x)) };
}
