// The walls of a 2D map and what is seen past them: straight segments on the floor plane, a door among them stops
// sight only while it is closed. Pure and flat — a 2D scene has no heights; the 3D scenes have shared/sight. The server
// alone asks it (server/walls.ts): a player's page gets the area his characters see, never the walls.

import { WALL_MIN, type MapWall } from './map2d.ts';
import type { Vec2 } from './model.ts';

/** A segment that stops sight, metres. */
export interface Seg { ax: number; az: number; bx: number; bz: number; door?: string }

/** A wall this close to an eye does not stop it: a figurine that stands on a wall looks to both sides, metres. */
const TOUCH = 0.01;
/** How far to the side of a wall's end a ray goes past it, radians. */
const PAST = 1e-5;
/** The rays asked of a wall go this far past its ends, radians: more than any slack of the numbers. */
const ASIDE = 1e-3;
/** Points of a seen area closer to a straight line than this are left out, metres. */
const FLAT = 0.004;
/** A figurine is seen when its middle or a spot this far from it is, metres. */
const BODY = 0.35;

/** What stops sight now: every wall that is not low, and the doors that are not open. */
export const blocking = (walls: readonly MapWall[], open: ReadonlySet<string>): Seg[] => holding(walls.filter((w) => !w.low), open);

/** What stops a player's figurine now: every wall, the low ones too, and the doors that are not open. */
export function holding(walls: readonly MapWall[], open: ReadonlySet<string>): Seg[] {
  const out: Seg[] = [];
  for (const w of walls) {
    if (w.door !== undefined && open.has(w.door)) continue;
    out.push({ ax: w.a[0], az: w.a[1], bx: w.b[0], bz: w.b[1], ...(w.door !== undefined ? { door: w.door } : {}) });
  }
  return out;
}

/** Two walls this near to one line are the same wall, metres: no more than the rounding of a slanting one. */
const SAME_LINE = 0.0015;

/**
 * What the walls that are there leave of a new one along the same line: rooms side by side share a wall, not two.
 * `near`: how far off its line a wall may lie, metres. What is left begins at the very end of the other wall, so that no
 * gap opens between them; a wall a little to the side stays whole, as others may end on it.
 */
export function uncovered(walls: readonly MapWall[], a: Vec2, b: Vec2, near = SAME_LINE): MapWall[] {
  const len = Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [ux, uz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const along = (p: Vec2): number => (p[0] - a[0]) * ux + (p[1] - a[1]) * uz;
  const off = (p: Vec2): number => Math.abs((p[0] - a[0]) * uz - (p[1] - a[1]) * ux);
  type End = { t: number; at: Vec2 };
  let parts: Array<[End, End]> = [[{ t: 0, at: a }, { t: len, at: b }]];
  for (const w of walls) {
    if (w.low || off(w.a) > near || off(w.b) > near) continue;
    const [from, to] = [{ t: along(w.a), at: w.a }, { t: along(w.b), at: w.b }].sort((x, y) => x.t - y.t);
    parts = parts.flatMap(([x, y]): Array<[End, End]> => (to.t <= x.t || from.t >= y.t ? [[x, y]] : [[x, from], [to, y]]));
  }
  return parts.filter(([x, y]) => y.t - x.t >= WALL_MIN).map(([x, y]) => ({ a: [x.at[0], x.at[1]], b: [y.at[0], y.at[1]] }));
}

/** An id for a new door: a random one, as numbers in a row would tell the players of a door they have not seen. */
export function newDoor(walls: readonly MapWall[]): string {
  const taken = new Set(walls.map((w) => w.door));
  let id: string;
  do id = `door-${Math.random().toString(36).slice(2, 8)}`; while (taken.has(id));
  return id;
}

/** Metres from a point to a segment. */
export function gapTo(s: Seg, x: number, z: number): number {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2));
  return Math.hypot(x - s.ax - t * dx, z - s.az - t * dz);
}

/** The walls an eye at a point has before it: without those it touches. */
export const facing = (segs: readonly Seg[], x: number, z: number): Seg[] => segs.filter((s) => gapTo(s, x, z) > TOUCH);

/** Whether the straight way between two points crosses no wall but the door `past`; a wall that only the far end touches does not count. */
export function clearWay(segs: readonly Seg[], x0: number, z0: number, x1: number, z1: number, past?: string): boolean {
  const rx = x1 - x0;
  const rz = z1 - z0;
  const len = Math.hypot(rx, rz);
  if (len === 0) return true;
  const end = 1 - TOUCH / len;
  for (const s of segs) {
    if (past !== undefined && s.door === past) continue;
    const t = along(s, x0, z0, rx, rz);
    if (t !== null && t < end) return false;
  }
  return true;
}

/**
 * Whether a figurine goes straight from one point to another: no wall between, and not onto a wall, from where the next
 * step would be behind it. A wall it stands on already (a door was closed on it, the GM put it there) does not hold it.
 */
export function freeStep(segs: readonly Seg[], a: Vec2, b: Vec2): boolean {
  const rx = b[0] - a[0];
  const rz = b[1] - a[1];
  if (rx === 0 && rz === 0) return true;
  for (const s of segs) {
    if (gapTo(s, a[0], a[1]) <= TOUCH) continue;
    if (gapTo(s, b[0], b[1]) <= TOUCH) return false;
    const t = along(s, a[0], a[1], rx, rz);
    if (t !== null && t <= 1) return false;
  }
  return true;
}

/** Where the ray from a point along `r` meets the segment, in lengths of `r`; null when it does not. Ends count. */
function along(s: Seg, x: number, z: number, rx: number, rz: number): number | null {
  const sx = s.bx - s.ax;
  const sz = s.bz - s.az;
  const d = rx * sz - rz * sx;
  if (Math.abs(d) < 1e-12) return null;
  const qx = s.ax - x;
  const qz = s.az - z;
  const u = (qx * rz - qz * rx) / d;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const t = (qx * sz - qz * sx) / d;
  return t > 0 ? t : null;
}

/** The walls that may part the middle of a figurine or a thing at a point from its side. */
export const beside = (segs: readonly Seg[], x: number, z: number): Seg[] => segs.filter((s) => {
  const gap = gapTo(s, x, z);
  return gap > TOUCH && gap <= BODY;
});

/**
 * Whether an eye sees a figurine or a thing standing at a point: its middle, or a spot of its body no wall parts from
 * it. `front`: the walls the eye has before it (`facing`), `near`: those `beside` the body, `range`: how far it sees, metres.
 */
export function seesPast(front: readonly Seg[], near: readonly Seg[], eye: Vec2, x: number, z: number, range = Infinity): boolean {
  const far = (px: number, pz: number): boolean => Math.hypot(px - eye[0], pz - eye[1]) > range;
  if (!far(x, z) && clearWay(front, eye[0], eye[1], x, z)) return true;
  for (const [dx, dz] of [[BODY, 0], [-BODY, 0], [0, BODY], [0, -BODY]] as const) {
    if (!far(x + dx, z + dz) && clearWay(near, x, z, x + dx, z + dz) && clearWay(front, eye[0], eye[1], x + dx, z + dz)) return true;
  }
  return false;
}

/** The same of one question alone, with all the walls. */
export const seesBody = (segs: readonly Seg[], eye: Vec2, x: number, z: number): boolean => seesPast(facing(segs, eye[0], eye[1]), beside(segs, x, z), eye, x, z);

/**
 * The area an eye sees inside a map of `w` × `h` metres, as a polygon round it: a ray to every end of a wall and just
 * past it on both sides, each cut at the first wall it meets. `range`: how far the eye sees, metres; a ring round it
 * stops the rays as a wall would.
 */
export function seenArea(segs: readonly Seg[], eye: Vec2, w: number, h: number, range = Infinity): Vec2[] {
  const [ex, ez] = eye;
  // the edge of the map stops the rays; an eye outside it carries the edge along
  const x0 = Math.min(0, ex - 1);
  const z0 = Math.min(0, ez - 1);
  const x1 = Math.max(w, ex + 1);
  const z1 = Math.max(h, ez + 1);
  const edge: Seg[] = [
    { ax: x0, az: z0, bx: x1, bz: z0 }, { ax: x1, az: z0, bx: x1, bz: z1 }, { ax: x1, az: z1, bx: x0, bz: z1 }, { ax: x0, az: z1, bx: x0, bz: z0 },
  ];
  const all = [...edge, ...ring(eye, range), ...facing(range === Infinity ? segs : segs.filter((s) => gapTo(s, ex, ez) < range), ex, ez)];
  const angles = new Set<number>();
  for (const s of all) for (const [x, z] of [[s.ax, s.az], [s.bx, s.bz]] as const) {
    const a = Math.atan2(z - ez, x - ex);
    angles.add(a - PAST).add(a).add(a + PAST);
  }
  const rays = Float64Array.from(angles).sort();
  const rx = rays.map(Math.cos);
  const rz = rays.map(Math.sin);
  const best = new Float64Array(rays.length).fill(Infinity);
  /** Cuts at the wall the rays between two angles. */
  const cut = (s: Seg, from: number, to: number): void => {
    for (let i = firstFrom(rays, from); i < rays.length && rays[i] <= to; i++) {
      const t = along(s, ex, ez, rx[i], rz[i]);
      if (t !== null && t < best[i]) best[i] = t;
    }
  };
  for (const s of all) {
    // a wall is asked only of the rays that go its way: it takes less than half a turn round the eye
    const a = Math.atan2(s.az - ez, s.ax - ex);
    let turn = Math.atan2(s.bz - ez, s.bx - ex) - a;
    if (turn > Math.PI) turn -= 2 * Math.PI;
    else if (turn < -Math.PI) turn += 2 * Math.PI;
    const from = Math.min(a, a + turn) - ASIDE;
    const to = Math.max(a, a + turn) + ASIDE;
    cut(s, from, to);
    // the angles go round at half a turn
    if (from < -Math.PI) cut(s, from + 2 * Math.PI, Infinity);
    if (to > Math.PI) cut(s, -Infinity, to - 2 * Math.PI);
  }
  const pts: Vec2[] = [];
  best.forEach((t, i) => {
    if (t < Infinity) pts.push([ex + rx[i] * t, ez + rz[i] * t]);
  });
  return straightened(pts);
}

/** Sides of the ring a dark place draws round an eye. */
const RING = 48;

/** Its sides touch the circle from outside, so nothing within the range is cut; none when the eye sees any far. */
function ring([x, z]: Vec2, range: number): Seg[] {
  if (range === Infinity) return [];
  const r = range / Math.cos(Math.PI / RING);
  const at = (i: number): Vec2 => [x + r * Math.cos((i * 2 * Math.PI) / RING), z + r * Math.sin((i * 2 * Math.PI) / RING)];
  return Array.from({ length: RING }, (_, i) => {
    const [a, b] = [at(i), at(i + 1)];
    return { ax: a[0], az: a[1], bx: b[0], bz: b[1] };
  });
}

/** The place of the first number not under `v` in a sorted list. */
function firstFrom(sorted: Float64Array, v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Without the points that lie on the line between their neighbours, to a millimetre. */
function straightened(pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = out[out.length - 1] ?? pts[pts.length - 1];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    const off = len < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / len;
    if (off > FLAT || pts.length <= 3) out.push([Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]);
  }
  return out;
}

// ── What was seen before: a picture of the map in small cells, a bit each ────

/** The cells of the seen-before picture: their number across and down, over the whole map. */
export interface SeenGrid { cols: number; rows: number }

const CELL = 0.25;
const SIDE = 256;

export function seenGrid(w: number, h: number): SeenGrid {
  const cell = Math.max(CELL, Math.max(w, h) / SIDE);
  return { cols: Math.max(1, Math.ceil(w / cell - 1e-9)), rows: Math.max(1, Math.ceil(h / cell - 1e-9)) };
}

export const seenBytes = (g: SeenGrid): number => Math.ceil((g.cols * g.rows) / 8);
export const bitOf = (bits: Uint8Array, i: number): boolean => (bits[i >> 3] & (1 << (i & 7))) !== 0;

/** Marks the cells whose middle lies in the area; true when one was new. */
export function markSeen(bits: Uint8Array, g: SeenGrid, w: number, h: number, area: readonly Vec2[]): boolean {
  let fresh = false;
  const cw = w / g.cols;
  const ch = h / g.rows;
  for (let row = 0; row < g.rows; row++) {
    const z = (row + 0.5) * ch;
    const xs: number[] = [];
    for (let i = 0, j = area.length - 1; i < area.length; j = i++) {
      const [xi, zi] = area[i];
      const [xj, zj] = area[j];
      if (zi > z !== zj > z) xs.push(((xj - xi) * (z - zi)) / (zj - zi) + xi);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const to = Math.min(g.cols - 1, Math.floor(xs[k + 1] / cw - 0.5));
      for (let col = Math.max(0, Math.ceil(xs[k] / cw - 0.5)); col <= to; col++) {
        const i = row * g.cols + col;
        if (bitOf(bits, i)) continue;
        bits[i >> 3] |= 1 << (i & 7);
        fresh = true;
      }
    }
  }
  return fresh;
}

/** The same picture over a map of another size: `kx`, `kz` turn a share of the new map into a share of the old one. */
export function refitSeen(bits: Uint8Array, was: SeenGrid, now: SeenGrid, kx: number, kz: number): Uint8Array {
  const out = new Uint8Array(seenBytes(now));
  for (let row = 0; row < now.rows; row++) {
    const r = Math.floor(((row + 0.5) / now.rows) * kz * was.rows);
    if (r < 0 || r >= was.rows) continue;
    for (let col = 0; col < now.cols; col++) {
      const c = Math.floor(((col + 0.5) / now.cols) * kx * was.cols);
      if (c < 0 || c >= was.cols || !bitOf(bits, r * was.cols + c)) continue;
      const i = row * now.cols + col;
      out[i >> 3] |= 1 << (i & 7);
    }
  }
  return out;
}

// ── The walls a player knows, for the page that raises them ──────────────────

/** A plain piece of wall, metres. */
export interface Piece { a: Vec2; b: Vec2 }

/** Walls whose ends are this near go on one into the other, metres. */
const JOINT = 0.01;

/**
 * The walls of a kind with those along one line joined into one, whatever pieces the map has them in: a secret door in a
 * wall leaves no seam, and neither its place nor its length can be read off the pieces.
 */
export function joined(walls: readonly Pick<MapWall, 'a' | 'b'>[]): Piece[] {
  const out: Piece[] = [];
  // the same list whatever the order in the map: the order would tell which one was drawn when
  const rest = walls.map(({ a, b }): Piece => (a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? { a: [a[0], a[1]], b: [b[0], b[1]] } : { a: [b[0], b[1]], b: [a[0], a[1]] }))
    .sort((p, q) => p.a[0] - q.a[0] || p.a[1] - q.a[1] || p.b[0] - q.b[0] || p.b[1] - q.b[1]);
  for (let next = rest.shift(); next !== undefined; next = rest.shift()) {
    let one = next;
    for (let i = 0; i < rest.length; i++) {
      const more = joint(one, rest[i]);
      if (more === null) continue;
      one = more;
      rest.splice(i, 1);
      i = -1;
    }
    out.push(one);
  }
  return out;
}

/** Two walls on one line that meet or overlap as one; null otherwise. The first is the one that begins earlier. */
function joint(p: Piece, q: Piece): Piece | null {
  const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
  const [ux, uz] = [(p.b[0] - p.a[0]) / len, (p.b[1] - p.a[1]) / len];
  const off = (v: Vec2): number => Math.abs((v[0] - p.a[0]) * uz - (v[1] - p.a[1]) * ux);
  if (off(q.a) > SAME_LINE || off(q.b) > SAME_LINE) return null;
  const at = (v: Vec2): number => (v[0] - p.a[0]) * ux + (v[1] - p.a[1]) * uz;
  const [s, e] = [at(q.a), at(q.b)];
  if (Math.min(s, e) > len + JOINT || Math.max(s, e) < -JOINT) return null;
  const ends = [{ t: 0, v: p.a }, { t: len, v: p.b }, { t: s, v: q.a }, { t: e, v: q.b }].sort((x, y) => x.t - y.t);
  return { a: ends[0].v, b: ends[3].v };
}

/**
 * The pieces of a wall that are known: beside which, on one side or the other, the map is (`known` of a point), looked at
 * every `step` metres. A single look in a long wall is no piece: at a corner it would be the end of a wall behind it.
 */
export function knownPieces({ a, b }: Piece, step: number, known: (x: number, z: number) => boolean): Piece[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [ux, uz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const side = step * 0.8;
  const n = Math.max(1, Math.ceil(len / step - 1e-9));
  const at = (i: number): Vec2 => [a[0] + (ux * len * i) / n, a[1] + (uz * len * i) / n];
  const out: Piece[] = [];
  let from = -1;
  for (let i = 0; i <= n; i++) {
    const t = ((i + 0.5) * len) / n;
    const [x, z] = [a[0] + ux * t, a[1] + uz * t];
    if (i < n && (known(x - uz * side, z + ux * side) || known(x + uz * side, z - ux * side))) {
      if (from < 0) from = i;
      continue;
    }
    if (from >= 0 && (i - from > 1 || n < 3)) out.push({ a: at(from), b: at(i) });
    from = -1;
  }
  return out;
}

// ── Doors as they are drawn ──────────────────────────────────────────────────

export type Bar = Pick<MapWall, 'a' | 'b'>;
/** A doorway wider than this has two leaves, metres: more than a cell. */
const TWO_LEAVES = 2.2;

/** The bars of an open door: from its first post, turned a quarter aside; of a wide one a half from each post. */
export function openLeaves({ a, b }: Bar): Bar[] {
  const two = Math.hypot(b[0] - a[0], b[1] - a[1]) > TWO_LEAVES;
  const k = two ? 0.5 : 1;
  const aside = [-(b[1] - a[1]) * k, (b[0] - a[0]) * k];
  return (two ? [a, b] : [a]).map((post) => ({ a: post, b: [post[0] + aside[0], post[1] + aside[1]] }));
}
