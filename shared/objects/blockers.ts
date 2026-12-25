// What stops a figurine: footprints on the ground with a height interval, and the rule that tests a move against them.
// No three, no DOM, no Node.

import type { Id, ObjectBody, ShapePart, ShapeSpec, Vec2, Vec3 } from '../model.ts';
import { areaOutline } from './zones.ts';

export const BLOCK = {
  /** Metres a figurine steps up: a thing whose top is at most this far above the feet does not block. */
  STEP: 0.4,
  /** The room a figurine needs above its feet: a thing whose underside is at least this high is passed under, and an opening lets a figurine through when it is open from STEP up to this height. A figurine lower than this needs only its own height. */
  PASS: 1.2,
  /** A figurine may come this close to a footprint. */
  SKIN: 0.01,
  /** A moving figurine is tested every this many metres of its way. */
  STRIDE: 0.1,
  /** Half the thickness of the rim of a solid zone of body 'wall' or 'dome'. */
  RIM: 0.15,
  /** A wall is cut into bands no higher than this where an opening bounds it. */
  BAND: 0.2,
} as const;

/** A footprint with a height interval. World metres; [x, z] on the ground, y0..y1 in height. */
export type PartFoot =
  | { kind: 'box'; c: Vec2; half: Vec2; ry: number; y0: number; y1: number }
  | { kind: 'disc'; c: Vec2; r: number; y0: number; y1: number }
  /** A simple polygon; it may be concave. */
  | { kind: 'poly'; pts: Vec2[]; y0: number; y1: number };
/** A thing that stops a figurine. `walk`: figurines stand on its top (y1). */
export type Blocker = PartFoot & { id: Id; walk: boolean };
/** The figurine: baseRadius(look) and lookHeight(look). */
export interface Mover { r: number; h: number }
/** A wall as the rule sees it: a side of a room, or a prism of axis 'z'. Frame: `s` along it from `origin`, y up from `origin[1]`. */
export interface SideShape { origin: Vec3; ry: number; len: number; height: number; t: number; openings: Array<{ s0: number; s1: number; sill: number; top: number }> }

/** Rounding noise of a few operations: a figurine that keeps its gap to the metre's last digits keeps it. */
const EPS = 1e-9;
/** Along a wall, its solid is sampled this often. */
const WALL_STEP = 0.05;
/** The step of the numeric gradient that gives the face a sliding figurine follows. */
const NORMAL_STEP = 1e-5;
/** Half the width of a model's stand-in box per metre of its height: a model blocks what its stand-in would. */
const MODEL_HALF = 0.3;

/**
 * Ground [x, z] of a point given in a frame turned by `ry` about +Y, as three.js turns an object: the frame's +Z points
 * along (sin ry, cos ry), its +X along (cos ry, -sin ry).
 */
function turn(x: number, z: number, ry: number): Vec2 {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return [x * c + z * s, -x * s + z * c];
}

/** A point of an object's own frame on the ground of the world: scaled by `s`, turned by `ry`, moved to `p`. */
function place(p: Vec3, ry: number, s: number, x: number, z: number): Vec2 {
  const [u, v] = turn(s * x, s * z, ry);
  return [p[0] + u, p[2] + v];
}

/** Whether a figurine with its feet at `feetY` meets the blocker at all: `b.y1 > feetY + STEP` and `b.y0 < feetY + min(m.h, PASS)`. */
export function relevant(b: Blocker, feetY: number, m: Mover): boolean {
  return b.y1 > feetY + BLOCK.STEP && b.y0 < feetY + Math.min(m.h, BLOCK.PASS);
}

/** Distance from a point to a segment on the ground. */
function toSegment(x: number, z: number, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const k = len2 > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / len2)) : 0;
  return Math.hypot(x - a[0] - k * dx, z - a[1] - k * dz);
}

/** Even-odd test: whether a point lies inside a polygon. */
function within(pts: readonly Vec2[], x: number, z: number): boolean {
  let inner = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inner = !inner;
  }
  return inner;
}

/** Signed distance from a point to a polygon's outline: negative inside. */
function polyGap(pts: readonly Vec2[], x: number, z: number): number {
  let d = Infinity;
  for (let i = 0; i < pts.length; i++) d = Math.min(d, toSegment(x, z, pts[i], pts[(i + 1) % pts.length]));
  return within(pts, x, z) ? -d : d;
}

/** Signed ground distance from a point to the footprint: positive outside, 0 on the edge, negative inside (minus the distance to the nearest edge). */
export function gap(b: PartFoot, x: number, z: number): number {
  switch (b.kind) {
    case 'disc':
      return Math.hypot(x - b.c[0], z - b.c[1]) - b.r;
    case 'box': {
      const [u, v] = turn(x - b.c[0], z - b.c[1], -b.ry);
      const qx = Math.abs(u) - b.half[0];
      const qz = Math.abs(v) - b.half[1];
      return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
    }
    case 'poly':
      return polyGap(b.pts, x, z);
  }
}

/**
 * How far one looks level from `p` along (dx, dz), a unit, before a footprint, up to `far` metres; Infinity: past none.
 * A footprint that lies over or under the height of `p` is not in the way, nor one that `p` is in.
 */
export function levelHit(list: readonly Blocker[], p: Vec3, dx: number, dz: number, far: number): number {
  let end = Infinity;
  for (const b of list) {
    if (b.y0 > p[1] || b.y1 < p[1] || !(gap(b, p[0], p[2]) > 0)) continue;
    // nothing of the footprint is nearer than the gap, so a step of it is safe
    for (let r = 0; r <= Math.min(far, end);) {
      const free = gap(b, p[0] + dx * r, p[2] + dz * r);
      if (free < BLOCK.SKIN) {
        end = Math.min(end, r);
        break;
      }
      r += free;
    }
  }
  return end;
}

/** Ids of the relevant blockers whose footprint comes closer to `p` than the radius. */
export function inside(p: Vec3, m: Mover, list: readonly Blocker[]): Id[] {
  return list.filter((b) => relevant(b, p[1], m) && gap(b, p[0], p[2]) < m.r).map((b) => b.id);
}

const lerp = (a: Vec3, b: Vec3, t: number): Vec3 =>
  t >= 1 ? [b[0], b[1], b[2]] : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

interface Leg { p: Vec3; hit: Blocker | null }

/**
 * One straight leg. Each candidate has a floor for the clearance of the figurine's rim: 0 for a blocker that leaves
 * `from` free, and the clearance at `from` for one that already holds it, so that it lets the figurine out and never
 * deeper in.
 */
function sweep(from: Vec3, to: Vec3, m: Mover, cands: readonly Blocker[]): Leg {
  const floors = cands.map((b) => Math.min(0, gap(b, from[0], from[2]) - m.r) - EPS);
  const stopper = (t: number): Blocker | null => {
    const x = from[0] + (to[0] - from[0]) * t;
    const z = from[2] + (to[2] - from[2]) * t;
    for (let i = 0; i < cands.length; i++) if (gap(cands[i], x, z) - m.r < floors[i]) return cands[i];
    return null;
  };
  const d = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const n = Math.max(1, Math.ceil(d / BLOCK.STRIDE));
  for (let k = 1; k <= n; k++) {
    if (stopper(k / n) === null) continue;
    let lo = (k - 1) / n;
    let hi = k / n;
    while ((hi - lo) * d > BLOCK.SKIN) {
      const mid = (lo + hi) / 2;
      if (stopper(mid) === null) lo = mid;
      else hi = mid;
    }
    return { p: lerp(from, to, lo), hit: stopper(hi) };
  }
  return { p: lerp(from, to, 1), hit: null };
}

/** The outward normal of a footprint at a ground point, or null where it has none. */
function normal(b: PartFoot, x: number, z: number): Vec2 | null {
  const h = NORMAL_STEP;
  const nx = gap(b, x + h, z) - gap(b, x - h, z);
  const nz = gap(b, x, z + h) - gap(b, x, z - h);
  const len = Math.hypot(nx, nz);
  return len > EPS * h ? [nx / len, nz / len] : null;
}

/**
 * How far the figurine gets on the straight leg from `from` to `to`, tested every STRIDE and halved to the contact.
 * Blockers are judged at the height of `from`. A blocker that already holds `from` does not trap the figurine and
 * does not let it through either: along the leg its gap may grow or stay, and the leg ends at the first sample whose
 * gap is lower than the gap at `from` (a tolerance of 1e-9, not SKIN), so a held figurine never goes deeper. `skip`: blockers left out (the thing whose top is the goal).
 * `slide`: what is left of the leg continues once along the footprint that was touched. `hit`: the blocker that stopped it.
 */
export function advance(from: Vec3, to: Vec3, m: Mover, list: readonly Blocker[], o: { slide?: boolean; skip?: readonly Id[] } = {}): { p: Vec3; hit: Id | null } {
  const skip = new Set(o.skip ?? []);
  const cands = list.filter((b) => !skip.has(b.id) && relevant(b, from[1], m));
  const first = sweep(from, to, m, cands);
  if (first.hit === null || o.slide !== true) return { p: first.p, hit: first.hit?.id ?? null };
  const n = normal(first.hit, first.p[0], first.p[2]);
  let rx = to[0] - first.p[0];
  let rz = to[2] - first.p[2];
  if (n !== null) {
    const into = rx * n[0] + rz * n[1];
    if (into < 0) {
      rx -= into * n[0];
      rz -= into * n[1];
    }
  }
  const second = sweep(first.p, [first.p[0] + rx, to[1], first.p[2] + rz], m, cands);
  return { p: second.p, hit: (second.hit ?? first.hit).id };
}

/** A box along a segment of the ground, `r` to either side and beyond either end. */
function spanBox(a: Vec2, b: Vec2, r: number, y0: number, y1: number): PartFoot {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz);
  return { kind: 'box', c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], half: [r, len / 2 + r], ry: len > 0 ? Math.atan2(dx, dz) : 0, y0, y1 };
}

// ── Walls ────────────────────────────────────────────────────────────────────

/** A solid stretch of a wall in its own frame: `a..b` along it, `v0..v1` up. */
interface Stretch { a: number; b: number; v0: number; v1: number }

/** Whether a point lies in a polygon or on its outline. */
function covers(pts: readonly Vec2[], u: number, v: number): boolean {
  return polyGap(pts, u, v) <= EPS;
}

const sorted = (xs: number[]): number[] => {
  const out: number[] = [];
  for (const x of [...xs].sort((p, q) => p - q)) if (out.length === 0 || x - out[out.length - 1] > EPS) out.push(x);
  return out;
};

/**
 * The solid of a wall from `s0` to `s1` along it and `v0` to `v1` up. Heights are cut at `levels` and, across each of
 * the `fine` ranges, every BAND; inside a band the wall is sampled every 5 cm, starting a new cell at each of `breaks`,
 * at the bottom, the middle and the top of the band, and a cell is open when all three are open. Each solid run of a
 * band is one stretch; the stretches of neighbouring bands that run alike are joined.
 */
function wallSolid(
  s0: number, s1: number, v0: number, v1: number,
  levels: readonly number[], fine: ReadonlyArray<readonly [number, number]>, breaks: readonly number[],
  open: (u: number, v: number) => boolean,
): Stretch[] {
  const inRange = (x: number, lo: number, hi: number) => x > lo + EPS && x < hi - EPS;
  const cuts = [v0, v1, ...levels.filter((y) => inRange(y, v0, v1))];
  for (const [lo, hi] of fine) {
    const a = Math.max(v0, lo);
    const b = Math.min(v1, hi);
    if (!(b > a)) continue;
    for (let y = a; y < b - EPS; y += BLOCK.BAND) cuts.push(y);
    cuts.push(b);
  }
  const heights = sorted(cuts);
  const edges = sorted([s0, s1, ...breaks.filter((s) => inRange(s, s0, s1))]);
  const cells: Array<[number, number]> = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const n = Math.max(1, Math.ceil((edges[i + 1] - edges[i]) / WALL_STEP - EPS));
    for (let k = 0; k < n; k++) cells.push([edges[i] + ((edges[i + 1] - edges[i]) * k) / n, k + 1 === n ? edges[i + 1] : edges[i] + ((edges[i + 1] - edges[i]) * (k + 1)) / n]);
  }
  const done: Stretch[] = [];
  let rising: Stretch[] = [];
  for (let i = 0; i + 1 < heights.length; i++) {
    const lo = heights[i];
    const hi = heights[i + 1];
    const mid = (lo + hi) / 2;
    const runs: Array<[number, number]> = [];
    for (const [a, b] of cells) {
      const u = (a + b) / 2;
      if (open(u, lo) && open(u, mid) && open(u, hi)) continue;
      const last = runs[runs.length - 1];
      if (last !== undefined && last[1] === a) last[1] = b;
      else runs.push([a, b]);
    }
    const next: Stretch[] = [];
    for (const [a, b] of runs) {
      const below = rising.find((r) => r.a === a && r.b === b);
      if (below !== undefined) {
        below.v1 = hi;
        next.push(below);
      } else {
        next.push({ a, b, v0: lo, v1: hi });
      }
    }
    for (const r of rising) if (!next.includes(r)) done.push(r);
    rising = next;
  }
  return [...done, ...rising].sort((p, q) => p.v0 - q.v0 || p.a - q.a);
}

/**
 * The solid of a wall as boxes with their real heights. The height of the wall is cut at the sill and the top of every
 * opening; the wall is sampled every 5 cm along its length at the bottom, the middle and the top of each band, and a
 * sample is open when all three lie in an opening. Each solid stretch of a band is one box from the band's bottom to its
 * top; boxes of neighbouring bands with the same stretch are joined. A wall without openings is one box. Its thickness lies behind the line of `origin`
 * and `ry` (z from -t to 0 in its frame), as room() builds a side.
 */
export function sideBlockers(id: Id, side: SideShape): Blocker[] {
  const open = (u: number, v: number) =>
    side.openings.some((o) => u >= o.s0 - EPS && u <= o.s1 + EPS && v >= o.sill - EPS && v <= o.top + EPS);
  const solid = wallSolid(
    0, side.len, 0, side.height,
    side.openings.flatMap((o) => [o.sill, o.top]), [], side.openings.flatMap((o) => [o.s0, o.s1]), open,
  );
  return solid.map((r) => {
    const [x, z] = turn((r.a + r.b) / 2, -side.t / 2, side.ry);
    return {
      kind: 'box', c: [side.origin[0] + x, side.origin[2] + z], half: [(r.b - r.a) / 2, side.t / 2], ry: side.ry,
      y0: side.origin[1] + r.v0, y1: side.origin[1] + r.v1, id, walk: false,
    };
  });
}

/** Whether an outline fills the rectangle of its bounds, so that nothing beside it is open. */
function fillsBounds(outline: readonly Vec2[]): boolean {
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const box = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  return Math.abs(Math.abs(area) / 2 - box) <= 1e-9 * Math.max(1, box);
}

/** A prism of axis 'z' as a wall: open beside its outline; its thickness runs from z = 0 to z = h. */
function prismWall(id: Id, outline: readonly Vec2[], h: number, p: Vec3, ry: number, s: number, walk: boolean): Blocker[] {
  const xs = outline.map((q) => q[0]);
  const ys = outline.map((q) => q[1]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const open = (u: number, v: number) => !covers(outline, u, v);
  const fine: Array<[number, number]> = fillsBounds(outline) ? [] : [[lo, hi]];
  const solid = wallSolid(Math.min(...xs), Math.max(...xs), lo, hi, ys, fine, xs, open);
  return solid.map((r) => {
    const c = place(p, ry, s, (r.a + r.b) / 2, h / 2);
    return { kind: 'box', c, half: [(s * (r.b - r.a)) / 2, (s * h) / 2], ry, y0: p[1] + s * r.v0, y1: p[1] + s * r.v1, id, walk };
  });
}

// ── Footprints of objects ────────────────────────────────────────────────────

/** A box per box part, a disc per cylinder and ball, in the world: the parts' frame scaled by `s`, turned by `ry`, moved to `p`. */
function partsFeet(parts: readonly ShapePart[], p: Vec3, ry: number, s: number): PartFoot[] {
  return parts.map((part): PartFoot => {
    const c = place(p, ry, s, part.at[0], part.at[2]);
    const y = p[1] + s * part.at[1];
    if (part.kind === 'box') {
      return { kind: 'box', c, half: [(s * part.size[0]) / 2, (s * part.size[2]) / 2], ry: ry + (part.ry ?? 0), y0: y, y1: y + s * part.size[1] };
    }
    if (part.kind === 'cyl') return { kind: 'disc', c, r: s * Math.max(part.r, part.top ?? part.r), y0: y, y1: y + s * part.h };
    return { kind: 'disc', c, r: s * part.r, y0: y - s * part.r, y1: y + s * part.r };
  });
}

/** A box per box part, a disc per cylinder and ball, a box per span of a tube, the outline of a prism of axis 'y', sideBlockers for a prism of axis 'z', a model's collision parts as parts or without them one box. */
export function shapeBlockers(id: Id, shape: ShapeSpec, p: Vec3, ry: number, s: number, walk: boolean): Blocker[] {
  const foot = (f: PartFoot): Blocker => ({ ...f, id, walk });
  switch (shape.kind) {
    case 'parts':
      return partsFeet(shape.parts, p, ry, s).map(foot);
    case 'model': {
      if (shape.collide !== undefined && shape.collide.length > 0) return partsFeet(shape.collide, p, ry, s).map(foot);
      const half = MODEL_HALF * s * shape.height;
      return [foot({ kind: 'box', c: [p[0], p[2]], half: [half, half], ry, y0: p[1], y1: p[1] + s * shape.height })];
    }
    case 'tube': {
      const out: Blocker[] = [];
      for (let i = 0; i + 1 < shape.pts.length; i++) {
        const a = shape.pts[i];
        const b = shape.pts[i + 1];
        const y0 = p[1] + s * (Math.min(a[1], b[1]) - shape.r);
        const y1 = p[1] + s * (Math.max(a[1], b[1]) + shape.r);
        out.push(foot(spanBox(place(p, ry, s, a[0], a[2]), place(p, ry, s, b[0], b[2]), s * shape.r, y0, y1)));
      }
      return out;
    }
    case 'prism':
      if (shape.axis === 'z') return prismWall(id, shape.outline, shape.h, p, ry, s, walk);
      return [foot({ kind: 'poly', pts: shape.outline.map(([x, z]) => place(p, ry, s, x, z)), y0: p[1], y1: p[1] + s * shape.h })];
  }
}

/**
 * A solid zone: its inside for the bodies 'flat' and 'haze'; a box of 2 × RIM along every edge of its outline for 'wall'
 * and 'dome'. A zone stops figurines at least as high as PASS, so that a flat mark with no height is a barrier too.
 */
export function zoneBlockers(id: Id, body: Extract<ObjectBody, { kind: 'zone' }>, p: Vec3, ry: number, s: number): Blocker[] {
  const ring = areaOutline(body.area).map(([x, z]) => place(p, ry, s, x, z));
  const y0 = p[1];
  const y1 = p[1] + Math.max(s * body.h, BLOCK.PASS);
  if (body.look.body === 'flat' || body.look.body === 'haze') return [{ kind: 'poly', pts: ring, y0, y1, id, walk: false }];
  return ring.map((a, i) => ({ ...spanBox(a, ring[(i + 1) % ring.length], BLOCK.RIM, y0, y1), id, walk: false }));
}

/** The footprints of a scene piece (one per part, as built: `ScenePiece.parts[i].foot`) moved by its displacement about the pivot. */
export function partBlockers(id: Id, feet: readonly PartFoot[], pivot: Vec3, p: Vec3, ry: number, s: number, walk: boolean): Blocker[] {
  const move = (q: Vec2): Vec2 => {
    const [u, v] = turn(s * (q[0] - pivot[0]), s * (q[1] - pivot[2]), ry);
    return [pivot[0] + u + p[0], pivot[2] + v + p[2]];
  };
  const y = (h: number) => pivot[1] + s * (h - pivot[1]) + p[1];
  return feet.map((f): Blocker => {
    switch (f.kind) {
      case 'box':
        return { kind: 'box', c: move(f.c), half: [s * f.half[0], s * f.half[1]], ry: f.ry + ry, y0: y(f.y0), y1: y(f.y1), id, walk };
      case 'disc':
        return { kind: 'disc', c: move(f.c), r: s * f.r, y0: y(f.y0), y1: y(f.y1), id, walk };
      case 'poly':
        return { kind: 'poly', pts: f.pts.map(move), y0: y(f.y0), y1: y(f.y1), id, walk };
    }
  });
}
