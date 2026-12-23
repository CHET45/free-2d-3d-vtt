// Timed motion of the objects of a scene: an object goes from one pose to another along a curve on the server clock, to
// a named stop or to any pose. The server stores the end pose in the record (`p`, `ry`) and the move beside it; every
// page evaluates the pose at a moment of the shared clock, so pages agree to the precision of their clocks, and a page
// that joins after the end sees the end. Pure: no three, no DOM, no Node.
//
// `poseAt` is the one evaluation: whatever later rides on an object (a carrier's passengers) reads the carrier's pose
// here at the same server moment, on the server and on every page; `carriedPose` composes a child with its carrier
// (shared/objects/carry.ts reads every carried pose through it).

import type { Id, Motion, MotionCurve, ObjectsFile, ObjectStop, Pose, SceneObject, Vec3 } from '../model.ts';
import { stopsOf } from './traits/read.ts';
import type { Traited } from './traits/read.ts';

export const MOTION = {
  /** Named stops of one object. */
  STOPS: [2, 8] as const,
  /** Characters of the id of a stop. */
  ID_MAX: 24,
  /** The length of a move, ms. */
  MS: [100, 20_000] as const,
  /** Metres an arc rises above its straight line. */
  APEX: [0, 50] as const,
  /** The pace of a move whose length the request leaves out: metres per second along the way… */
  SPEED: 1.5,
  /** …and radians per second of turn, whichever takes longer. */
  TURN: 1.5,
} as const;

const TAU = 2 * Math.PI;
/** The largest angle on the 3-decimal grid inside (−π, π], as the readers keep angles. */
const EDGE = Math.floor(Math.PI * 1000) / 1000;
const mm = (n: number) => Math.round(n * 1000) / 1000 + 0;
/** Radians into (−π, π] on the 3-decimal grid. */
function angle3(a: number): number {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r <= -Math.PI) r += TAU;
  return Math.min(EDGE, Math.max(-EDGE, mm(r)));
}
/** The shortest signed turn from `a` to `b`. */
const turnTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const ease = (k: number) => k * k * (3 - 2 * k);

/** The pose the record stands at when its move is over. */
export const restOf = (o: Pick<SceneObject, 'p' | 'ry'>): Pose => ({ p: [o.p[0], o.p[1], o.p[2]], ry: o.ry });

export function samePose(a: Pose, b: Pose): boolean {
  return a.p[0] === b.p[0] && a.p[1] === b.p[1] && a.p[2] === b.p[2] && a.ry === b.ry;
}

/** Whether the move still runs, or waits for its moment, at `now`. */
export function motionRuns(m: Motion | undefined, now: number): boolean {
  return m !== undefined && now < m.t0 + m.dur;
}

/** How far along its way a move is at the fraction `k` of its time: the ease of the curve. */
export function progress(curve: MotionCurve, k: number): number {
  return curve === 'ease' ? ease(k) : k;
}

/**
 * The pose of an object at the server moment `now`: the record's `p` and `ry` unless its move still runs; while it runs,
 * `from` until `t0`, then along the curve. The turn takes the short way round.
 */
export function poseAt(o: Pick<SceneObject, 'p' | 'ry' | 'motion'>, now: number): Pose {
  const m = o.motion;
  if (m === undefined || now >= m.t0 + m.dur) return restOf(o);
  const k = Math.min(1, Math.max(0, (now - m.t0) / m.dur));
  const e = progress(m.curve, k);
  const a = m.from;
  const b = m.to;
  const lift = m.curve === 'arc' ? 4 * (m.apex ?? 0) * k * (1 - k) : 0;
  return {
    p: [a.p[0] + (b.p[0] - a.p[0]) * e, a.p[1] + (b.p[1] - a.p[1]) * e + lift, a.p[2] + (b.p[2] - a.p[2]) * e],
    ry: a.ry + turnTo(a.ry, b.ry) * e,
  };
}

/** The length of a move between two poses at the default pace, within MOTION.MS. */
export function travelMs(from: Pose, to: Pose): number {
  const way = Math.hypot(to.p[0] - from.p[0], to.p[1] - from.p[1], to.p[2] - from.p[2]) / MOTION.SPEED;
  const turn = Math.abs(turnTo(from.ry, to.ry)) / MOTION.TURN;
  return Math.min(MOTION.MS[1], Math.max(MOTION.MS[0], Math.round(Math.max(way, turn) * 1000)));
}

/** The rise of an arc the request leaves out: a quarter of the way over the ground, at least half a metre. */
export function defaultApex(from: Pose, to: Pose): number {
  const ground = Math.hypot(to.p[0] - from.p[0], to.p[2] - from.p[2]);
  return mm(Math.min(MOTION.APEX[1], Math.max(0.5, ground / 4)));
}

/** The stop the record stands at (its end pose), or null between stops and without stops. */
export function stopAt(o: Pick<SceneObject, 'p' | 'ry'> & Traited): ObjectStop | null {
  const rest = restOf(o);
  return stopsOf(o)?.find((s) => samePose(s, rest)) ?? null;
}

/** What a request may say of a move beyond where to: its length, curve and the rise of an arc. */
export interface MoveSpec { dur?: number; curve?: MotionCurve; apex?: number }

/**
 * The move from where the object stands at `at` (mid-move included) to `to`, starting at `at`; null when it stands
 * there already and nothing runs. The start is put on the grid the records keep (millimetres, thousandths of a radian).
 */
export function motionTo(o: Pick<SceneObject, 'p' | 'ry' | 'motion'>, to: Pose, at: number, spec: MoveSpec = {}): Motion | null {
  const here = poseAt(o, at);
  const from: Pose = { p: [mm(here.p[0]), mm(here.p[1]), mm(here.p[2])], ry: angle3(here.ry) };
  const end: Pose = { p: [to.p[0], to.p[1], to.p[2]], ry: to.ry };
  if (samePose(from, end) && !motionRuns(o.motion, at)) return null;
  const curve = spec.curve ?? 'ease';
  const m: Motion = { from, to: end, t0: at, dur: spec.dur ?? travelMs(from, end), curve };
  if (curve === 'arc') m.apex = spec.apex ?? defaultApex(from, end);
  return m;
}

/**
 * Object `id` goes to `to` from the server moment `at`: the record takes the end pose and the move. 'same': it stands
 * there already, or goes there now; 'broken': a destroyed object stays where it lies.
 */
export function moveObject(f: ObjectsFile, id: Id, to: Pose, at: number, spec: MoveSpec = {}): ObjectsFile | 'not-found' | 'broken' | 'same' {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined) return 'not-found';
  if (o.wreck !== null) return 'broken';
  if (samePose(restOf(o), to)) return 'same';
  const motion = motionTo(o, to, at, spec);
  if (motion === null) return 'same';
  const next: SceneObject = { ...o, p: [to.p[0], to.p[1], to.p[2]], ry: to.ry, motion };
  return { ...f, objects: f.objects.map((x) => (x.id === id ? next : x)) };
}

/** The pose of the stop `stop` of the object; null when it has no such stop. */
export function stopPose(o: Pick<SceneObject, 'traits'>, stop: string): Pose | null {
  const s = o.traits.route?.stops.find((x) => x.id === stop);
  return s === undefined ? null : { p: [s.p[0], s.p[1], s.p[2]], ry: s.ry };
}

/**
 * A record put back by an undo or a redo, when the record it replaces was moved by a timed move and stands elsewhere:
 * it goes back from where that one stands at `at`, with the same length and curve, so every page plays the way back.
 * Otherwise `was` comes back as it is.
 */
export function movedBack(was: SceneObject, now: SceneObject | undefined, at: number): SceneObject {
  const m = now?.motion;
  if (now === undefined || m === undefined || samePose(restOf(was), restOf(now))) return was;
  const spec: MoveSpec = { dur: m.dur, curve: m.curve };
  // (a record that rides something goes back through the air from where it is, and rides `was`'s carrier after)
  if (m.apex !== undefined) spec.apex = m.apex;
  const back = motionTo(now, restOf(was), at, spec);
  if (back === null) return was;
  // the way back leaves the hand (or the thing) the record rides now, which a viewer may not be allowed to know
  if (now.carrier !== undefined) back.left = { kind: now.carrier.kind, id: now.carrier.id };
  return { ...was, motion: back };
}

/**
 * The record's running move `m` aimed at a new end `to` at the server moment `now`, landing when it would have: before
 * its start only the end changes; mid-way it goes on from where it is now, along the rest of its curve (an arc keeps
 * the rise of its remaining part: the apex times the square of the part left), for the time left (at least the
 * shortest move a record keeps). `left` stays: the move still left that hand.
 */
export function retarget(o: Pick<SceneObject, 'p' | 'ry' | 'motion'>, m: Motion, to: Pose, now: number): Motion {
  const end: Pose = { p: [to.p[0], to.p[1], to.p[2]], ry: to.ry };
  if (now <= m.t0) return { ...m, to: end };
  const k = Math.min(1, (now - m.t0) / m.dur);
  const here = poseAt({ p: o.p, ry: o.ry, motion: m }, now);
  const t0 = Math.round(now);
  const next: Motion = {
    from: { p: [mm(here.p[0]), mm(here.p[1]), mm(here.p[2])], ry: angle3(here.ry) },
    to: end, t0, dur: Math.max(MOTION.MS[0], m.t0 + m.dur - t0), curve: m.curve,
  };
  if (m.curve === 'arc') next.apex = mm((m.apex ?? 0) * (1 - k) * (1 - k));
  if (m.left !== undefined) next.left = { kind: m.left.kind, id: m.left.id };
  return next;
}

// ── Frames: what a carried record composes with ──────────────────────────────

/**
 * Where a record stands in the world: the point its own frame starts at (metres) and its turn about +Y. For a piece the
 * own frame starts at its pivot as built moved by `p`, and `ry` turns about that pivot; for a drawn shape at `p`.
 */
export interface Frame { o: Vec3; ry: number }

/** Radians into (−π, π]. */
export function wrapAngle(a: number): number {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r <= -Math.PI) r += TAU;
  return r + 0;
}

/** `v` turned by `a` radians about +Y, as three's `rotation.y`: own +Z goes to (sin a, 0, cos a). */
export function turnY(v: Readonly<Vec3>, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s + 0, v[1] + 0, -v[0] * s + v[2] * c + 0];
}

/** The frame of a record standing at `pose` whose own frame starts at `base` (a piece's pivot as built; 0 for a shape). */
export function frameOfPose(pose: Pose, base: Readonly<Vec3>): Frame {
  return { o: [base[0] + pose.p[0], base[1] + pose.p[1], base[2] + pose.p[2]], ry: pose.ry };
}

/** The frame of a child sitting at `offset` (the carrier's own axes) turned by `ry` on a carrier standing in `carrier`. */
export function onCarrier(carrier: Frame, offset: Readonly<Vec3>, ry: number): Frame {
  const d = turnY(offset, carrier.ry);
  return { o: [carrier.o[0] + d[0], carrier.o[1] + d[1], carrier.o[2] + d[2]], ry: wrapAngle(carrier.ry + ry) };
}

/** Where `child` sits on a carrier standing in `carrier`: the inverse of `onCarrier`, on the grid the records keep. */
export function offsetOn(carrier: Frame, child: Frame): { offset: Vec3; ry: number } {
  const d = turnY([child.o[0] - carrier.o[0], child.o[1] - carrier.o[1], child.o[2] - carrier.o[2]], -carrier.ry);
  return { offset: [mm(d[0]), mm(d[1]), mm(d[2])], ry: angle3(child.ry - carrier.ry) };
}

/** A pose on the grid the records keep: millimetres and thousandths of a radian. */
export function onGrid(pose: Pose): Pose {
  return { p: [mm(pose.p[0]), mm(pose.p[1]), mm(pose.p[2])], ry: angle3(pose.ry) };
}

/**
 * The world-pose helper of carrying: the pose, in the form its record keeps (`p` from `childBase`: a piece's pivot as
 * built, 0 for a shape and a figurine's feet), of a child sitting at `c.offset`, `c.ry` on a carrier standing in
 * `carrier` (for an object `frameOfPose` of its `poseAt` at some moment and its base; for a figurine its hand). Carrier
 * `poseAt` ∘ pivot ∘ child offset; not put on the grid.
 */
export function carriedPose(carrier: Frame, c: { offset: Readonly<Vec3>; ry: number }, childBase: Readonly<Vec3>): Pose {
  const f = onCarrier(carrier, c.offset, c.ry);
  return { p: [f.o[0] - childBase[0] + 0, f.o[1] - childBase[1] + 0, f.o[2] - childBase[2] + 0], ry: f.ry };
}
