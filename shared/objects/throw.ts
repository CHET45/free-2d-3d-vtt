// A thing in hand: the generic parts of what the GM does with a held thing (a key thing of a scene, any
// object of a scene). It goes into a figurine's hand (`giveTo`), is put on the ground at a point (`placeAt`) or is
// thrown along an arc to a point or into a figurine's hand (`throwTo`). Each is one record of the objects file, so the
// server journals it as any change and its undo plays the way back (motion.ts `movedBack`). Pure: no three, no DOM, no
// Node.
//
// The flight is a timed move of the record (motion.ts, curve 'arc') stamped by the server; every page draws it from
// the shared clock. A throw into a hand stores the carrier at once and the arc beside it: while the arc runs the record
// flies through the world, then it rides the hand (carry.ts `objectFrame`). The move remembers the carrier it left
// (`Motion.left`), so a viewer who may not know that carrier is there gets the end alone (shared/view.ts).

import type { Carrier, Id, Motion, ObjectsFile, Pose, SceneObject, Token, Vec3 } from '../model.ts';
import { frameOf } from '../sight/occluders.ts';
import type { FrameSource } from '../sight/occluders.ts';
import { baseOf, basesOf, carrierFrame, groundPose, objectPoseAt, readerOf, seat } from './carry.ts';

export { groundPose };
import { carriedPose, defaultApex, MOTION, onGrid, poseAt, samePose } from './motion.ts';

export const THROW = {
  /** The length of a throw, ms: at least a short toss, at most a long lob. */
  MS: [400, 4_000] as const,
  /** A throw takes this long, ms, plus the way at PACE. */
  LEAD: 350,
  /** Metres per second along the straight line. */
  PACE: 10,
  /** A thing put on the ground goes there in this long, ms. */
  PLACE_MS: 500,
} as const;

/** The own box of a thing: where its own frame starts (`origin`) and its extent in that frame, unscaled. */
type OwnBox = { origin: Readonly<Vec3>; min: Readonly<Vec3>; max: Readonly<Vec3> };

const mm = (n: number) => Math.round(n * 1000) / 1000 + 0;
const NO_FRAMES: FrameSource = { origin: [0, 0, 0], frames: new Map() };

/** The own box of the record: a drawn shape from its body; a piece from the sight frames; null otherwise. */
export function ownBox(o: SceneObject, src: FrameSource | null): OwnBox | null {
  if (o.body.kind === 'zone') return null;
  if (o.body.kind === 'shape') return frameOf(o, NO_FRAMES);
  return src === null ? null : frameOf(o, src);
}

/** The offset (the hand's own axes, no turn) that puts the middle of a thing's box, scaled by `s`, at the hand point. */
export function handOffset(box: Pick<OwnBox, 'min' | 'max'>, s: number): Vec3 {
  return [0, 1, 2].map((i) => mm((-s * (box.min[i] + box.max[i])) / 2)) as Vec3;
}

/** The straight distance of a flight, metres: from where it starts to where it ends. */
export function flightMetres(m: Pick<Motion, 'from' | 'to'>): number {
  return Math.hypot(m.to.p[0] - m.from.p[0], m.to.p[1] - m.from.p[1], m.to.p[2] - m.from.p[2]);
}

/** The length of a throw between two poses at the pace of a throw, within THROW.MS. */
export function throwMs(from: Pose, to: Pose): number {
  const ms = THROW.LEAD + (flightMetres({ from, to }) / THROW.PACE) * 1000;
  return Math.min(THROW.MS[1], Math.max(THROW.MS[0], Math.round(ms)));
}

/**
 * `n + 1` points of the record's way along a move, start and end included: what the GM's aim draws and what a scene's
 * line test reads (the record's `p`; add the middle of its box for the middle's way).
 */
export function flightPoints(m: Motion, n = 24): Vec3[] {
  const rec = { p: m.to.p, ry: m.to.ry, motion: m };
  return Array.from({ length: n + 1 }, (_, i) => poseAt(rec, m.t0 + (m.dur * i) / n).p);
}

/** A move of the record from `from` to `to` starting at `at`; `left` the carrier it leaves. */
function flight(from: Pose, to: Pose, at: number, spec: { ms?: number; apex?: number; curve: 'arc' | 'ease' }, left: Carrier | undefined): Motion {
  const m: Motion = { from, to: { p: [to.p[0], to.p[1], to.p[2]], ry: to.ry }, t0: at, dur: spec.ms ?? throwMs(from, to), curve: spec.curve };
  if (spec.curve === 'arc') m.apex = Math.min(MOTION.APEX[1], Math.max(MOTION.APEX[0], spec.apex ?? defaultApex(from, to)));
  if (left !== undefined) m.left = { kind: left.kind, id: left.id };
  return m;
}

const swap = (f: ObjectsFile, o: SceneObject): ObjectsFile => ({ ...f, objects: f.objects.map((x) => (x.id === o.id ? o : x)) });

/** Where the record stands at `at` (mid-flight included), on the grid; null when its carrier cannot be placed. */
function hereAt(f: ObjectsFile, tokens: readonly Token[], o: SceneObject, at: number, src: FrameSource | null): Pose | null {
  const here = objectPoseAt(readerOf(f, tokens, basesOf(src)), o, at);
  return here === null ? null : onGrid(here);
}

/**
 * The object `id` in the hand of the figurine `token`, the middle of its box at the hand point, turned as the hand.
 * 'same': it is there already; null: the object, the figurine or a base is not known.
 */
export function giveTo(f: ObjectsFile, tokens: readonly Token[], id: Id, token: Id, at: number, src: FrameSource | null): ObjectsFile | 'same' | null {
  const o = f.objects.find((x) => x.id === id);
  const box = o === undefined ? null : ownBox(o, src);
  if (o === undefined || box === null || !tokens.some((t) => t.id === token)) return null;
  const offset = handOffset(box, o.s);
  const c = o.carrier;
  if (c !== undefined && c.kind === 'token' && c.id === token && c.ry === 0 && c.offset.every((v, i) => v === offset[i]) && o.motion === undefined) return 'same';
  return seat(f, tokens, id, { kind: 'token', id: token }, at, basesOf(src), { offset, ry: 0 });
}

/**
 * The object `id` put on the ground: the middle of its bottom at `q`, turned `ry` (default: as it stands at `at`). It
 * leaves whatever carries it and goes there in a short move from `at` (`ms`, default THROW.PLACE_MS). 'same': it lies
 * there already; null: a base is not known.
 */
export function placeAt(
  f: ObjectsFile, tokens: readonly Token[], id: Id, q: Readonly<Vec3>, at: number, src: FrameSource | null, o2: { ry?: number; ms?: number } = {},
): ObjectsFile | 'same' | null {
  const o = f.objects.find((x) => x.id === id);
  const box = o === undefined ? null : ownBox(o, src);
  if (o === undefined || box === null) return null;
  const from = hereAt(f, tokens, o, at, src);
  if (from === null) return null;
  const to = groundPose(box, o.s, q, o2.ry ?? from.ry);
  if (o.carrier === undefined && samePose(from, to)) return 'same';
  const { carrier: _c, motion: _m, ...rest } = o;
  const motion = flight(from, to, at, { ms: o2.ms ?? THROW.PLACE_MS, curve: 'ease' }, o.carrier);
  return swap(f, { ...rest, p: to.p, ry: to.ry, motion });
}

/** Where a throw goes: a point on the ground, or a figurine's hand. */
export type ThrowTarget = { at: Vec3 } | { token: Id };

/**
 * The object `id` thrown along an arc from where it is at `at`: to the point `target.at`, where it lies after (the
 * middle of its bottom there), or into the hand of the figurine `target.token`, where it rides after. `ms`: the length
 * (default by the way, `throwMs`); `apex`: how high it rises above the straight line (default a quarter of the way over
 * the ground). 'same': it is there already; null: the object, the figurine or a base is not known.
 */
export function throwTo(
  f: ObjectsFile, tokens: readonly Token[], id: Id, target: ThrowTarget, at: number, src: FrameSource | null, spec: { ms?: number; apex?: number },
): { file: ObjectsFile; motion: Motion } | 'same' | null {
  const o = f.objects.find((x) => x.id === id);
  const box = o === undefined ? null : ownBox(o, src);
  if (o === undefined || box === null) return null;
  const from = hereAt(f, tokens, o, at, src);
  if (from === null) return null;
  const { carrier: _c, motion: _m, ...rest } = o;
  if ('at' in target) {
    const to = groundPose(box, o.s, target.at, from.ry);
    if (samePose(from, to)) return 'same';
    const motion = flight(from, to, at, { ...spec, curve: 'arc' }, o.carrier);
    return { file: swap(f, { ...rest, p: to.p, ry: to.ry, motion }), motion };
  }
  const base = baseOf(o, basesOf(src));
  if (base === null || !tokens.some((t) => t.id === target.token)) return null;
  const read = readerOf(f, tokens, basesOf(src));
  const link: Carrier = { kind: 'token', id: target.token, offset: handOffset(box, o.s), ry: 0 };
  /** Where the hand holds the thing at the server moment `t`: a figurine walking a path is caught where it is then. */
  const inHand = (t: number): Pose | null => {
    const hand = carrierFrame(read, { kind: 'token', id: target.token }, t);
    return hand === null ? null : onGrid(carriedPose(hand, link, base));
  };
  // the length follows the way to where the hand is then, so ask twice: the hand now, then the hand at that landing
  const first = inHand(at);
  if (first === null) return null;
  let ms = spec.ms ?? throwMs(from, first);
  let to = inHand(at + ms);
  if (to === null) return null;
  if (spec.ms === undefined) {
    ms = throwMs(from, to);
    to = inHand(at + ms) ?? to;
  }
  if (samePose(from, to)) return 'same';
  const motion = flight(from, to, at, { ...spec, ms, curve: 'arc' }, o.carrier);
  return { file: swap(f, { ...rest, p: to.p, ry: to.ry, carrier: link, motion }), motion };
}
