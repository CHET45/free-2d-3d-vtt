// The prepared break of a box-like object: its box split into convex fragments in the style of what it is made of
// (shatter.ts), each with a resting pose on the floor away from the blow or, for torn metal, bent where it stood, and
// the flight every page draws from the moment of the break to that rest. Deterministic: the same box, style, seed and
// blow give the same wreck, and the flight is a function of the piece and the server clock alone. No physics, no
// three, no DOM, no Node.

import { LIMITS } from '../limits.ts';
import type { Piece, Vec3 } from '../model.ts';
import type { WreckInit } from '../protocol.ts';
import type { SightBox } from './mech.ts';
import type { Poly } from './polytope.ts';
import { centroidOf, cross, dot, FACE_LOOP_MAX, faceNormal, norm, volumeOf } from './polytope.ts';
import type { BreakStyle } from './shatter.ts';
import { defaultPieces, innerColor, shatterCells } from './shatter.ts';

export type Quat = [number, number, number, number];

/** What breaks: a box turned about +Y (world metres), the floor its pieces come to rest on, its colours. */
export interface FractureInput {
  box: SightBox;
  floor: number;
  /** 1..8 colours '#rrggbb', the main one first: the pieces take the first three, the fresh break a shade of the first. */
  colors: string[];
  /** How it breaks; default 'stone'. */
  style?: BreakStyle;
  seed: number;
  /** The world point the blow came from: the pieces fly away from it. */
  from: Vec3;
  /** How fast the pieces leave, m/s: 2, 4 or 7. */
  speed: number;
  /** How many pieces; default by size. */
  pieces?: number;
}

/** A hash of a text as a seed: the same id breaks the same way. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32: numbers in [0, 1) from a seed. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mm = (n: number) => Math.round(n * 1000) / 1000 + 0;
const q4 = (n: number) => Math.round(n * 10_000) / 10_000 + 0;

/** Ground [x, z] of a point turned by `ry` about +Y, as three.js turns an object. */
function turn(x: number, z: number, ry: number): [number, number] {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return [x * c + z * s, -x * s + z * c];
}

// ── quaternions, x y z w ──────────────────────────────────────────────────────

function mul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
const about = (axis: 0 | 1 | 2, angle: number): Quat => {
  const q: Quat = [0, 0, 0, Math.cos(angle / 2)];
  q[axis] = Math.sin(angle / 2);
  return q;
};
/** The vector turned by a unit quaternion. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
function slerp(a: Quat, b: Quat, k: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const c: Quat = d < 0 ? [-b[0], -b[1], -b[2], -b[3]] : [b[0], b[1], b[2], b[3]];
  d = Math.abs(d);
  if (d > 0.9995) {
    const out: Quat = [a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k, a[2] + (c[2] - a[2]) * k, a[3] + (c[3] - a[3]) * k];
    const n = Math.hypot(...out);
    return [out[0] / n, out[1] / n, out[2] / n, out[3] / n];
  }
  const th = Math.acos(d);
  const sa = Math.sin((1 - k) * th) / Math.sin(th);
  const sb = Math.sin(k * th) / Math.sin(th);
  return [a[0] * sa + c[0] * sb, a[1] * sa + c[1] * sb, a[2] * sa + c[2] * sb, a[3] * sa + c[3] * sb];
}

// ── the cut ──────────────────────────────────────────────────────────────────

/** At most this many triangles in one wreck: the smallest pieces go first past it. */
export const WRECK_TRIS = 1000;

/** How far the pieces of a style fly, as a share of the speed of the blow. */
const FAR: Record<BreakStyle, number> = { stone: 1, wood: 1.1, glass: 0.6, metal: 0.5, card: 0.55 };

const fromTo = (a: Vec3, b: Vec3): Quat => {
  const r = dot(a, b) + 1;
  if (r < 1e-6) {
    const axis = norm(Math.abs(a[0]) > 0.9 ? cross(a, [0, 1, 0]) : cross(a, [1, 0, 0]));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(a, b);
  const n = Math.hypot(c[0], c[1], c[2], r);
  return [c[0] / n, c[1] / n, c[2] / n, r / n];
};
const axisAngle = (axis: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
/** w at least 0 and 4 decimals: the flight from the world's axes then turns the short way and ends exactly here. */
function stored(q: Quat): Quat {
  const n = Math.hypot(...q) * (q[3] < 0 ? -1 : 1);
  let out: Quat = [q4(q[0] / n), q4(q[1] / n), q4(q[2] / n), q4(q[3] / n)];
  // the request reader normalises and rounds again: settle on a quaternion that step keeps as it is
  for (let k = 0; k < 8; k++) {
    const l = Math.hypot(...out);
    const next: Quat = [q4(out[0] / l), q4(out[1] / l), q4(out[2] / l), q4(out[3] / l)];
    if (next.every((x, i) => x === out[i])) break;
    out = next;
  }
  return out;
}

/** Where the line from the blow to the middle of the box enters it, own frame; the blow's point when it is inside. */
function hitPoint(from: Vec3, half: Vec3): Vec3 {
  let t0 = 0;
  for (let k = 0; k < 3; k++) {
    const d = -from[k];
    if (Math.abs(d) < 1e-12) continue;
    const a = (-half[k] - from[k]) / d;
    const b = (half[k] - from[k]) / d;
    t0 = Math.max(t0, Math.min(a, b));
  }
  t0 = Math.min(1, t0);
  return [from[0] * (1 - t0), from[1] * (1 - t0), from[2] * (1 - t0)];
}

const trisOf = (poly: Poly) => poly.f.reduce((s, f) => s + f.length - 2, 0);

/** The piece of a solid in world metres: its origin at `o`, whole millimetres, welded after rounding; null when it falls apart. */
function pieceOf(world: Vec3[], faces: number[][], o: Vec3): { v: number[]; f: number[][] } | null {
  const keys = new Map<string, number>();
  const v: number[] = [];
  const remap = world.map((w) => {
    const x = Math.round((w[0] - o[0]) * 1000) + 0;
    const y = Math.round((w[1] - o[1]) * 1000) + 0;
    const z = Math.round((w[2] - o[2]) * 1000) + 0;
    const key = `${x},${y},${z}`;
    let i = keys.get(key);
    if (i === undefined) {
      i = v.length / 3;
      v.push(x, y, z);
      keys.set(key, i);
    }
    return i;
  });
  const f: number[][] = [];
  for (const face of faces) {
    const loop: number[] = [];
    for (const i of face) {
      const j = remap[i];
      if (loop[loop.length - 1] !== j && loop[0] !== j) loop.push(j);
    }
    if (loop.length >= 3) f.push(loop);
  }
  const n = v.length / 3;
  if (n < 4 || n > LIMITS.pieceVerts || f.length < 4 || f.length > LIMITS.pieceFaces || f.some((l) => l.length > FACE_LOOP_MAX)) return null;
  return { v, f };
}

/**
 * The wreck of the box: cells of its style cut from it, each resting on the floor away from the blow, or, for the parts
 * of torn metal, standing bent where it was. A flat thing (a door) throws its pieces out of its plane, to the side away
 * from the blow; anything else throws them outward. Small pieces fly further.
 */
export function fractureBox(i: FractureInput): WreckInit {
  const rand = random(i.seed);
  const { c, half, ry } = i.box;
  const style: BreakStyle = i.style ?? 'stone';
  const count = Math.min(LIMITS.wreckPieces, Math.max(2, Math.round(i.pieces ?? defaultPieces(style, half))));
  const toWorld = (q: Vec3): Vec3 => {
    const [x, z] = turn(q[0], q[2], ry);
    return [c[0] + x, c[1] + q[1], c[2] + z];
  };
  const axisWorld = (a: Vec3): Vec3 => {
    const [x, z] = turn(a[0], a[2], ry);
    return [x, a[1], z];
  };
  const [fx, fz] = turn(i.from[0] - c[0], i.from[2] - c[2], -ry);
  const fromLocal: Vec3 = [fx, i.from[1] - c[1], fz];
  const flatDir = Math.hypot(fx, fz) > 1e-6 ? norm([-fx, 0, -fz]) : ([0, 0, 1] as Vec3);
  let cells = shatterCells({ style, half, hit: hitPoint(fromLocal, half), dir: flatDir, rand, count });
  // within the count and the triangles of a wreck: the smallest loose pieces go first
  const tris = () => cells.reduce((s, cell) => s + trisOf(cell.poly), 0);
  while (cells.length > 2 && (cells.length > count || tris() > WRECK_TRIS)) {
    let drop = -1;
    cells.forEach((cell, k) => {
      if (cell.role !== 'base' && (drop < 0 || volumeOf(cell.poly) < volumeOf(cells[drop].poly))) drop = k;
    });
    cells = cells.filter((_x, k) => k !== drop);
  }
  const own = i.colors.slice(0, 3);
  const colors = own.length > 0 ? [...own, innerColor(style, own[0])] : [];
  const inner = colors.length - 1;
  const flat = Math.min(half[0], half[2]) < 0.35 * Math.max(half[0], half[2]);
  const thin = half[0] < half[2] ? 0 : 2;
  const wide = thin === 0 ? 2 : 0;
  const axisOf = (k: number): [number, number] => turn(k === 0 ? 1 : 0, k === 2 ? 1 : 0, ry);
  const normal = axisOf(thin);
  const along = axisOf(wide);
  const away = (c[0] - i.from[0]) * normal[0] + (c[2] - i.from[2]) * normal[1] >= 0 ? 1 : -1;
  const height = Math.max(1e-6, 2 * half[1]);
  const biggest = Math.max(...cells.map((cell) => volumeOf(cell.poly)));
  const pieces: Piece[] = [];
  /** Which pieces fell and may be pushed apart on the floor. */
  const fell: boolean[] = [];
  for (const cell of cells) {
    const local = centroidOf(cell.poly);
    const world = cell.poly.p.map(toWorld);
    const anchor = cell.hinges?.length ? toWorld(cell.hinges[0].at) : toWorld(local);
    const o: Vec3 = [mm(anchor[0]), mm(anchor[1]), mm(anchor[2])];
    const shape = pieceOf(world, cell.poly.f, o);
    if (shape === null) continue;
    const pts: Vec3[] = [];
    for (let k = 0; k < shape.v.length; k += 3) pts.push([shape.v[k] / 1000, shape.v[k + 1] / 1000, shape.v[k + 2] / 1000]);
    // boards and chunks mix the colours of the thing; torn steel and glass keep the main one
    const mixed = own.length > 1 && style !== 'metal' && style !== 'glass';
    const color = colors.length === 0 ? 0 : cell.inner ? inner : mixed && rand() < 0.3 ? 1 + Math.floor(rand() * (own.length - 1)) : 0;
    // a torn part stays where it was, bent: the turns about its hinges, given up for a fall if it would go under the floor
    const standing = cell.hinges ? stand(cell.hinges.map((h) => ({ at: toWorld(h.at), axis: axisWorld(h.axis), angle: h.angle })), o, pts, i.floor) : null;
    if (standing !== null) {
      pieces.push({ c: color, o, v: shape.v, f: shape.f, p: standing.p, q: standing.q });
      fell.push(false);
      continue;
    }
    // what it lies on: its largest side, or for a chunk sometimes the next, and for a bit any side not too small
    const sides = shape.f.map((face) => faceNormal({ p: pts, f: shape.f }, face)).sort((a, b) => b.area - a.area);
    const loose = cell.role === 'chip' || cell.role === 'scrap' || cell.role === 'crumple';
    const choices = loose ? sides.filter((s) => s.area >= 0.25 * sides[0].area) : cell.role === 'chunk' && rand() < 0.3 && sides.length > 1 ? [sides[1]] : [sides[0]];
    const down = choices[Math.floor(rand() * choices.length)].n;
    let q = mul(about(1, rand() * Math.PI * 2), fromTo(down, [0, -1, 0]));
    if (cell.role === 'crumple') q = mul(about(0, (rand() - 0.5) * 0.6), q);
    const rest = stored(q);
    // where it lands: out of the plane of a flat thing, else away from the blow; higher and smaller pieces fly further
    let dx: number;
    let dz: number;
    if (flat) {
      const spread = local[wide] / Math.max(1e-6, half[wide]) * 0.35 + (rand() - 0.5) * 0.3;
      dx = normal[0] * away + along[0] * spread;
      dz = normal[1] * away + along[1] * spread;
    } else {
      // away from the blow, fanned out from the middle of the thing
      const bx = anchor[0] - i.from[0];
      const bz = anchor[2] - i.from[2];
      const bl = Math.hypot(bx, bz);
      const [ox, oz] = turn(local[0], local[2], ry);
      const ol = Math.hypot(ox, oz);
      const [rx, rz] = turn(1, 0, rand() * Math.PI * 2);
      dx = (bl > 1e-6 ? (0.6 * bx) / bl : 0) + (ol > 1e-6 ? (0.4 * ox) / ol : 0) + 0.2 * rx;
      dz = (bl > 1e-6 ? (0.6 * bz) / bl : 0) + (ol > 1e-6 ? (0.4 * oz) / ol : 0) + 0.2 * rz;
      if (Math.hypot(dx, dz) < 1e-6) [dx, dz] = [rx, rz];
    }
    const len = Math.hypot(dx, dz);
    const lift = (local[1] + half[1]) / height;
    const small = 0.8 + 0.6 * (1 - Math.cbrt(volumeOf(cell.poly) / biggest));
    const dist = i.speed * FAR[style] * (0.18 + 0.12 * rand()) * (0.6 + 0.6 * lift) * small;
    let low = Infinity;
    for (const pt of pts) low = Math.min(low, rotate(rest, pt)[1]);
    const p: Vec3 = [mm(o[0] + (dx / len) * dist), mm(i.floor - low + 0.001), mm(o[2] + (dz / len) * dist)];
    pieces.push({ c: color, o, v: shape.v, f: shape.f, p, q: rest });
    fell.push(true);
  }
  // a flat thing keeps its pieces on the far side of its plane
  spreadOut(pieces, fell, rand, flat ? { c: [c[0], c[2]], n: [normal[0] * away, normal[1] * away] } : null);
  return { colors, pieces };
}

/**
 * Pushes the fallen pieces apart on the floor so they do not sink into each other: each is a disc of most of its reach
 * at rest; what stands bent stays and only pushes. A few rounds, deterministic.
 */
function spreadOut(pieces: Piece[], fell: boolean[], rand: () => number, side: { c: [number, number]; n: [number, number] } | null): void {
  const reach = pieces.map((p) => {
    let r = 0;
    for (let k = 0; k < p.v.length; k += 3) {
      const w = rotate(p.q, [p.v[k] / 1000, p.v[k + 1] / 1000, p.v[k + 2] / 1000]);
      r = Math.max(r, Math.hypot(w[0], w[2]));
    }
    return 0.7 * r;
  });
  const at = pieces.map((p) => [p.p[0], p.p[2]]);
  for (let round = 0; round < 10; round++) {
    let moved = false;
    for (let a = 0; a < pieces.length; a++) {
      for (let b = a + 1; b < pieces.length; b++) {
        if (!fell[a] && !fell[b]) continue;
        let dx = at[b][0] - at[a][0];
        let dz = at[b][1] - at[a][1];
        let d = Math.hypot(dx, dz);
        const gap = reach[a] + reach[b] - d;
        if (gap <= 0.005) continue;
        if (d < 1e-6) {
          [dx, dz] = turn(1, 0, rand() * Math.PI * 2);
          d = 1;
        }
        const share = fell[a] && fell[b] ? 0.5 : 1;
        const push = Math.min(gap, 0.6) * share;
        if (fell[a]) at[a] = [at[a][0] - (dx / d) * push, at[a][1] - (dz / d) * push];
        if (fell[b]) at[b] = [at[b][0] + (dx / d) * push, at[b][1] + (dz / d) * push];
        moved = true;
      }
    }
    if (side !== null) {
      for (let k = 0; k < at.length; k++) {
        const out = (at[k][0] - side.c[0]) * side.n[0] + (at[k][1] - side.c[1]) * side.n[1];
        if (fell[k] && out < 0.1) at[k] = [at[k][0] + side.n[0] * (0.1 - out), at[k][1] + side.n[1] * (0.1 - out)];
      }
    }
    if (!moved) break;
  }
  pieces.forEach((p, k) => {
    if (fell[k]) p.p = [mm(at[k][0]), p.p[1], mm(at[k][1])];
  });
}

/**
 * The rest of a piece turned about hinges in order (world points and axes), its origin `o` and points `pts` around it;
 * the first turn is halved until nothing of it goes under the floor, null when that never comes.
 */
function stand(hinges: Array<{ at: Vec3; axis: Vec3; angle: number }>, o: Vec3, pts: Vec3[], floor: number): { p: Vec3; q: Quat } | null {
  for (let tries = 0, k = 1; tries < 5; tries++, k /= 2) {
    // x' = Q x + t, one hinge after another
    let Q: Quat = [0, 0, 0, 1];
    let t: Vec3 = [0, 0, 0];
    hinges.forEach((h, n) => {
      const r = axisAngle(norm(h.axis), n === 0 ? h.angle * k : h.angle);
      const ra = rotate(r, h.at);
      const rt = rotate(r, t);
      Q = mul(r, Q);
      t = [rt[0] + h.at[0] - ra[0], rt[1] + h.at[1] - ra[1], rt[2] + h.at[2] - ra[2]];
    });
    const q = stored(Q);
    const ro = rotate(q, o);
    const p: Vec3 = [mm(ro[0] + t[0]), mm(ro[1] + t[1]), mm(ro[2] + t[2])];
    const low = Math.min(...pts.map((pt) => p[1] + rotate(q, pt)[1]));
    if (low >= floor - 0.002) return { p, q };
  }
  return null;
}



// ── the flight ───────────────────────────────────────────────────────────────

/** How long a piece flies from the moment of the break, ms: longer for a longer way and a deeper fall. */
export function flightMs(piece: Pick<Piece, 'o' | 'p'>): number {
  const d = Math.hypot(piece.p[0] - piece.o[0], piece.p[2] - piece.o[2]);
  const drop = Math.max(0, piece.o[1] - piece.p[1]);
  return Math.min(1600, Math.max(500, 450 + 220 * d + 250 * Math.sqrt(drop)));
}

/**
 * Where a piece is at the server moment `now` of a break at `at`: as cut until `at`, then on an arc to its rest, turning
 * from the world's axes to its resting turn, and at rest after `flightMs`.
 */
export function piecePoseAt(piece: Pick<Piece, 'o' | 'p' | 'q'>, at: number, now: number): { p: Vec3; q: Quat } {
  const k = Math.min(1, Math.max(0, (now - at) / flightMs(piece)));
  if (k <= 0) return { p: [piece.o[0], piece.o[1], piece.o[2]], q: [0, 0, 0, 1] };
  if (k >= 1) return { p: [piece.p[0], piece.p[1], piece.p[2]], q: [piece.q[0], piece.q[1], piece.q[2], piece.q[3]] };
  const d = Math.hypot(piece.p[0] - piece.o[0], piece.p[2] - piece.o[2]);
  // a piece that hardly moves (torn metal bending where it stands) turns about its origin without a hop
  const moved = Math.hypot(d, piece.p[1] - piece.o[1]);
  const hump = (0.15 + 0.12 * d) * Math.min(1, moved / 0.3);
  return {
    p: [
      piece.o[0] + (piece.p[0] - piece.o[0]) * k,
      piece.o[1] + (piece.p[1] - piece.o[1]) * k * k + hump * 4 * k * (1 - k),
      piece.o[2] + (piece.p[2] - piece.o[2]) * k,
    ],
    q: slerp([0, 0, 0, 1], piece.q, k),
  };
}
