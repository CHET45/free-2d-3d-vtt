// A move along a path: segments of one kind of movement each, played on the server clock at the pace of each kind (PATH_PACE). The server stores
// the end (`p`, `ry`, `up`) and the path beside it; every page asks `placeOnPath` where the figurine is at a moment of
// the shared clock, so pages agree to the precision of their clocks, and a page that joins after the end sees the end.
// Pure: no three, no DOM, no Node.
//
// `placeOnPath` is the one evaluation: the plain figurine slides and tilts by it, and a rig builds its frame's
// travel from the same answer.

import { LIMITS } from './limits.ts';
import type { PathKind, PathSeg, TokenPath, Vec3 } from './model.ts';
import { UP, rotateBy, surfaceFrame, surfaceQuat } from './surface.ts';
import type { Quat } from './surface.ts';

export const PATH = {
  /** The pace of a move whose request leaves it out, metres per second. */
  SPEED: 5,
  /** Metres either side of the joint of two segments over which the figurine turns from one normal onto the next. */
  BLEND: 0.25,
  /** The facing looks from this many metres behind the feet to this many ahead, so that it turns round a corner, not at it. */
  LOOK: 0.3,
  /** A segment starts where the one before it ended, to this many metres. */
  JOIN: 0.01,
} as const;

/**
 * The time a metre of each kind of segment takes against a metre run (the leaps, drops and swings
 * of the curse were too sharp). A move keeps its whole length in time; within it a body flies, falls and swings slower
 * and runs the rest a little faster.
 */
// Retuned the same day: falls, leaps and climbs had grown too slow beside the run; the run is now the slowest way on
// the ground, a fall the quickest, as gravity would have it.
// Leaps and drops were then made a little faster still.
export const PATH_PACE: Readonly<Record<PathKind, number>> = { run: 1.3, climb: 1.1, ceiling: 1.2, ladder: 1.15, leap: 1.3, drop: 0.95, swing: 1.4 };
const paceOf = (kind: PathKind): number => PATH_PACE[kind] ?? 1;

/** Every kind of segment, in the order of the level spec. */
export const PATH_KINDS: readonly PathKind[] = ['run', 'leap', 'climb', 'ceiling', 'swing', 'ladder', 'drop'];

/**
 * What a player's figurine may go along: the ways a body takes on foot. Ceilings and swings stay the GM's until the
 * scene's network decides per scene.
 */
export const PLAYER_PATH_KINDS: ReadonlySet<PathKind> = new Set<PathKind>(['run', 'leap', 'drop', 'ladder', 'climb']);

/** Where a figurine is on its path at one moment. */
export interface PathPlace {
  /** The feet, world metres. */
  p: Vec3;
  /** The unit normal under the feet: the segment's, turning onto the next one's near a joint. */
  up: Vec3;
  /** The facing in the plane of `up`, along the way. */
  forward: Vec3;
  /** `forward` as the angle about `up` a token keeps (`surfaceFrame(up, ry).forward` is `forward`). */
  ry: number;
  /** The segment the feet are on, its kind, and how far along it: 0..1 and metres. */
  seg: number;
  kind: PathKind;
  progress: number;
  distance: number;
  /** Metres along the whole path. */
  metres: number;
  /** Metres per second right now; 0 once the path is over. */
  speed: number;
  /** The path is over: the figurine stands at its end. */
  done: boolean;
}

const TINY = 1e-9;
const TAU = 2 * Math.PI;
/** The largest angle on the 3-decimal grid inside (−π, π], as the readers keep angles. */
const EDGE = Math.floor(Math.PI * 1000) / 1000;

const dist = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const copy3 = (v: Readonly<Vec3>): Vec3 => [v[0], v[1], v[2]];
const smooth = (k: number) => k * k * (3 - 2 * k);

/** Radians into (−π, π] on the 3-decimal grid. */
function angle3(a: number): number {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r <= -Math.PI) r += TAU;
  return Math.min(EDGE, Math.max(-EDGE, Math.round(r * 1000) / 1000)) + 0;
}

function segLength(s: PathSeg): number {
  let len = 0;
  for (let i = 1; i < s.points.length; i++) len += dist(s.points[i - 1], s.points[i]);
  return len;
}

export function pathLength(segs: readonly PathSeg[]): number {
  return segs.reduce((sum, s) => sum + segLength(s), 0);
}

/** The length of a path in time: its metres, each segment's weighted by PATH_PACE of its kind. */
export function pathPacedLength(segs: readonly PathSeg[]): number {
  return segs.reduce((sum, s) => sum + segLength(s) * (PATH_PACE[s.kind] ?? 1), 0);
}

/** Where the path ends: the last point of the last segment, on its normal. Copies. */
export function pathEnd(segs: readonly PathSeg[]): { p: Vec3; up: Vec3 } {
  const last = segs[segs.length - 1];
  if (last === undefined || last.points.length === 0) return { p: [0, 0, 0], up: copy3(UP) };
  return { p: copy3(last.points[last.points.length - 1]), up: copy3(last.up) };
}

/**
 * The length of a move along `segs`, ms: at `speed` metres per second (PATH.SPEED when absent or not a number), kept
 * within LIMITS.pathSpeed, and never longer than LIMITS.pathMs: a longer way goes faster.
 */
export function pathDur(segs: readonly PathSeg[], speed?: number): number {
  const [slow, fast] = LIMITS.pathSpeed;
  const pace = speed !== undefined && Number.isFinite(speed) ? Math.min(fast, Math.max(slow, speed)) : PATH.SPEED;
  return Math.min(LIMITS.pathMs, Math.round((pathLength(segs) / pace) * 1000));
}

/** Whether the path still runs, or waits for its moment, at the server moment `now`. */
export function pathRuns(path: TokenPath | undefined, now: number): boolean {
  return path !== undefined && now < path.t0 + path.dur;
}

export function samePath(a: TokenPath | undefined, b: TokenPath | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (a.t0 !== b.t0 || a.dur !== b.dur || a.segs.length !== b.segs.length) return false;
  const sameList = (x: readonly Vec3[] | undefined, y: readonly Vec3[] | undefined) =>
    x === y || (x !== undefined && y !== undefined && x.length === y.length && x.every((v, i) => v[0] === y[i][0] && v[1] === y[i][1] && v[2] === y[i][2]));
  return a.segs.every((s, i) => {
    const o = b.segs[i];
    return s.kind === o.kind && sameList([s.up], [o.up]) && sameList(s.points, o.points) && sameList(s.holds, o.holds);
  });
}

export function copySegs(segs: readonly PathSeg[]): PathSeg[] {
  return segs.map((s) => {
    const seg: PathSeg = { kind: s.kind, points: s.points.map(copy3), up: copy3(s.up) };
    if (s.holds !== undefined) seg.holds = s.holds.map(copy3);
    return seg;
  });
}

/** A copy that shares nothing with `path`. */
export function copyPath(path: TokenPath): TokenPath {
  return { t0: path.t0, dur: path.dur, segs: copySegs(path.segs) };
}

// ── the polyline ───────────────────────────────────────────────────────────

interface Piece { a: Vec3; b: Vec3; len: number; start: number; seg: number }
/** `cost`: a segment's share of the move's time, its metres times PATH_PACE of its kind; `costStart`, `costTotal` in the same unit. */
interface Prepared { pieces: Piece[]; segStart: number[]; segLen: number[]; total: number; costStart: number[]; costTotal: number }

const prepared = new WeakMap<readonly PathSeg[], Prepared>();

/** The pieces of the path in order with the metres where each starts; once per list of segments. */
function prepare(segs: readonly PathSeg[]): Prepared {
  const known = prepared.get(segs);
  if (known) return known;
  const pieces: Piece[] = [];
  const segStart: number[] = [];
  const segLen: number[] = [];
  const costStart: number[] = [];
  let total = 0;
  let costTotal = 0;
  segs.forEach((s, si) => {
    segStart.push(total);
    costStart.push(costTotal);
    const from = total;
    for (let i = 1; i < s.points.length; i++) {
      const len = dist(s.points[i - 1], s.points[i]);
      pieces.push({ a: s.points[i - 1], b: s.points[i], len, start: total, seg: si });
      total += len;
    }
    segLen.push(total - from);
    costTotal += (total - from) * paceOf(s.kind);
  });
  const p: Prepared = { pieces, segStart, segLen, total, costStart, costTotal };
  prepared.set(segs, p);
  return p;
}

/** The point `m` metres along the path, within it. */
function pointAt(segs: readonly PathSeg[], prep: Prepared, m: number): Vec3 {
  const { pieces } = prep;
  if (pieces.length === 0) return pathEnd(segs).p;
  // the last piece that starts at or before m and has a length, so a joint belongs to the segment that starts there
  let lo = 0;
  let hi = pieces.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pieces[mid].start <= m) lo = mid;
    else hi = mid - 1;
  }
  const piece = pieces[lo];
  const k = piece.len > 0 ? Math.min(1, Math.max(0, (m - piece.start) / piece.len)) : 1;
  const { a, b } = piece;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** The metres along the path at the share `k` (0..1) of its time, and the segment there. */
function metresAt(segs: readonly PathSeg[], prep: Prepared, k: number): { m: number; seg: number } {
  if (prep.costTotal <= 0) return { m: k * prep.total, seg: segAt(prep, k * prep.total) };
  const c = k * prep.costTotal;
  let s = 0;
  for (let i = 1; i < prep.costStart.length; i++) if (prep.costStart[i] <= c && prep.segLen[i] > 0) s = i;
  const pace = paceOf(segs[s].kind);
  const m = Math.min(prep.segStart[s] + prep.segLen[s], prep.segStart[s] + (c - prep.costStart[s]) / pace);
  return { m: k >= 1 ? prep.total : m, seg: s };
}

/** The segment `m` metres along lies on: the last one that starts at or before it, the last of all at the end. */
function segAt(prep: Prepared, m: number): number {
  let s = 0;
  for (let i = 1; i < prep.segStart.length; i++) if (prep.segStart[i] <= m && prep.segLen[i] > 0) s = i;
  return s;
}

// ── the normal ─────────────────────────────────────────────────────────────

function slerp(a: Readonly<Quat>, b: Readonly<Quat>, k: number): Quat {
  let [bx, by, bz, bw] = b;
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  let wa = 1 - k;
  let wb = k;
  if (cos < 1 - 1e-9) {
    const angle = Math.acos(Math.min(1, cos));
    const sin = Math.sin(angle);
    wa = Math.sin((1 - k) * angle) / sin;
    wb = Math.sin(k * angle) / sin;
  }
  const q: Quat = [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
};

/** The normal `m` metres along: the segment's own, turning onto the neighbour's over PATH.BLEND either side of a joint. */
function upAt(segs: readonly PathSeg[], prep: Prepared, m: number, seg: number): Vec3 {
  const blendWith = (before: number): Vec3 | null => {
    const after = before + 1;
    if (before < 0 || after >= segs.length) return null;
    const joint = prep.segStart[after];
    const half = Math.min(PATH.BLEND, prep.segLen[before] / 2, prep.segLen[after] / 2);
    if (half <= TINY || Math.abs(m - joint) >= half) return null;
    const k = smooth((m - (joint - half)) / (2 * half));
    const q = slerp(surfaceQuat(segs[before].up), surfaceQuat(segs[after].up), k);
    return unit(rotateBy(q, UP));
  };
  return blendWith(seg) ?? blendWith(seg - 1) ?? copy3(segs[seg].up);
}

// ── the facing ─────────────────────────────────────────────────────────────

/** `d` laid into the plane of the unit normal `up`, as a unit vector; null when it has no part there. */
function inPlane(d: Vec3, up: Readonly<Vec3>): Vec3 | null {
  const k = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
  const f: Vec3 = [d[0] - up[0] * k, d[1] - up[1] * k, d[2] - up[2] * k];
  const len = Math.hypot(f[0], f[1], f[2]);
  if (len < 1e-6 * Math.max(1, Math.hypot(d[0], d[1], d[2]))) return null;
  return [f[0] / len, f[1] / len, f[2] / len];
}

/**
 * The facing `m` metres along on the normal `up`: from a little behind to a little ahead; where that has no part in the
 * surface (a drop straight down), the last piece before that has one, then the first after; null when none has.
 */
function forwardAt(segs: readonly PathSeg[], prep: Prepared, m: number, up: Readonly<Vec3>): Vec3 | null {
  const a = pointAt(segs, prep, Math.max(0, m - PATH.LOOK));
  const b = pointAt(segs, prep, Math.min(prep.total, m + PATH.LOOK));
  const near = inPlane([b[0] - a[0], b[1] - a[1], b[2] - a[2]], up);
  if (near) return near;
  const along = (p: Piece) => inPlane([p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]], up);
  for (let i = prep.pieces.length - 1; i >= 0; i--) {
    const p = prep.pieces[i];
    if (p.start > m) continue;
    const f = along(p);
    if (f) return f;
  }
  for (const p of prep.pieces) {
    if (p.start <= m) continue;
    const f = along(p);
    if (f) return f;
  }
  return null;
}

/** The angle about the unit normal `up` whose facing (`surfaceFrame(up, ry).forward`) is `forward`, which lies in its plane. */
export function facingRy(up: Readonly<Vec3>, forward: Readonly<Vec3>): number {
  const q = surfaceQuat(up);
  const l = rotateBy([-q[0], -q[1], -q[2], q[3]], forward);
  return Math.atan2(l[0], l[2]);
}

/**
 * The facing a token keeps at the end of `segs`: along the end of the way, in the stored form (thousandths of a
 * radian within (−π, π]); `ry` itself when no part of the way lies in the surface of the end.
 */
export function endFacing(segs: readonly PathSeg[], ry: number): number {
  const prep = prepare(segs);
  const { up } = pathEnd(segs);
  const f = forwardAt(segs, prep, prep.total, up);
  return f ? angle3(facingRy(up, f)) : ry;
}

/** The shortest signed turn from `a` to `b`. */
const turnTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** What the token stores at the end of its path: its facing, and its normal (absent: a floor). */
export interface PathRest { ry: number; up?: Readonly<Vec3> }

/**
 * Where the figurine is on `path` at the server moment `now`: at the start until `t0`, then over every segment at
 * the pace of its kind (PATH_PACE), at the end (`done`) from `t0 + dur`. `ry`: the facing where the way gives none (a fall straight down).
 * `rest`: the facing and normal the token stores at the end (a facing the request turned, a slope stored as a floor);
 * the figurine turns onto them over the last PATH.BLEND metres, so that it arrives standing as the table says.
 */
export function placeOnPath(path: TokenPath, now: number, ry = 0, rest?: PathRest): PathPlace {
  const { segs } = path;
  const prep = prepare(segs);
  const last = Math.max(0, segs.length - 1);
  const done = now >= path.t0 + path.dur;
  if (done || segs.length === 0) {
    const end = pathEnd(segs);
    const up = rest ? copy3(rest.up ?? UP) : end.up;
    const f = rest ? surfaceFrame(up, rest.ry).forward : forwardAt(segs, prep, prep.total, up) ?? surfaceFrame(up, ry).forward;
    return {
      p: end.p, up, forward: f, ry: rest ? rest.ry : facingRy(up, f), seg: last, kind: segs[last]?.kind ?? 'run', progress: 1,
      distance: prep.segLen[last] ?? 0, metres: prep.total, speed: 0, done: true,
    };
  }
  const k = path.dur > 0 ? Math.min(1, Math.max(0, (now - path.t0) / path.dur)) : 1;
  const { m, seg } = metresAt(segs, prep, k);
  let up = upAt(segs, prep, m, seg);
  // the last stretch turns onto what the token stores at the end
  const stretch = Math.min(PATH.BLEND, prep.total);
  const settle = rest && stretch > TINY && m > prep.total - stretch ? smooth((m - (prep.total - stretch)) / stretch) : 0;
  if (rest && settle > 0) up = unit(rotateBy(slerp(surfaceQuat(up), surfaceQuat(rest.up ?? UP), settle), UP));
  let forward = forwardAt(segs, prep, m, up) ?? surfaceFrame(up, ry).forward;
  let facing = facingRy(up, forward);
  if (rest && settle > 0) {
    facing += turnTo(facing, rest.ry) * settle;
    forward = surfaceFrame(up, facing).forward;
  }
  const distance = Math.min(prep.segLen[seg], Math.max(0, m - prep.segStart[seg]));
  return {
    p: pointAt(segs, prep, m),
    up,
    forward,
    ry: facing,
    seg,
    kind: segs[seg].kind,
    progress: prep.segLen[seg] > 0 ? distance / prep.segLen[seg] : 1,
    distance,
    metres: m,
    // the pace of this segment: a leap goes slower than the run before it
    speed: path.dur > 0 ? (prep.costTotal > 0 ? prep.costTotal : prep.total) / (path.dur / 1000) / (prep.costTotal > 0 ? paceOf(segs[seg].kind) : 1) : 0,
    done: false,
  };
}
