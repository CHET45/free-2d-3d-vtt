// An open surface made solid as a whole: its faces, the same faces `depth` behind them and a strip along its free edges,
// two triangles for one of a large sheet where a prism to each triangle takes eight (solids.ts). For scenes over the budget.
// What faces the looker is the surface as it was drawn; the back of a corner is mitred. Where the surface was made of more
// triangles before (thin.ts), the sheet reaches from the foremost of them to `depth` behind the hindmost. Pure.

import type { Vec3 } from '../model.ts';
import { cross, dot, sub } from '../objects/polytope.ts';
import type { Thin } from './thin.ts';

/** Two faces that fold back sharper than this, the cosine between their normals, are two sheets. */
const FOLD = -0.2;
/** A vertex whose faces look no more one way than this has no one back: the cosine to the middle of them. */
const ONE_WAY = 0.5;
/** What a vertex goes forward grows by no more than this where its faces look every way: the cosine, once more. */
const THORN = 0.25;
/** On top of what a surface goes forward: the grid of the weld takes back half a millimetre. */
const GRID = 0.001;
/** Between two steps, triangles. */
const STEP = 4096;
const EDGE_KEY = 67_108_864;

/**
 * Where the faces of the vertices look, each by the angle it takes there, however it is cut into triangles, and the least
 * cosine of a face to it. `faces`: the normal of a triangle of `tris`, null without an area.
 */
function* facingSteps(at: (v: number) => Vec3, tris: readonly number[], of: Iterable<number>, faces: ReadonlyArray<Vec3 | null>): Generator<void, { mean: Map<number, Vec3>; least: Map<number, number> }, void> {
  const mean = new Map<number, Vec3>(), least = new Map<number, number>();
  for (const t of of) {
    const n = faces[t];
    if (n === null) continue;
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k];
      const p = sub(at(tris[t * 3 + (k + 1) % 3]), at(v)), q = sub(at(tris[t * 3 + (k + 2) % 3]), at(v));
      const angle = Math.atan2(Math.hypot(...cross(p, q)), dot(p, q));
      const m = mean.get(v) ?? [0, 0, 0];
      for (let i = 0; i < 3; i++) m[i] += n[i] * angle;
      mean.set(v, m);
    }
  }
  yield;
  for (const [v, m] of mean) {
    const long = Math.hypot(...m);
    for (let i = 0; i < 3; i++) m[i] = long > 1e-9 ? m[i] / long : 0;
    least.set(v, 1);
  }
  for (const t of of) for (let k = 0; k < 3; k++) {
    const v = tris[t * 3 + k], n = faces[t];
    if (n !== null) least.set(v, Math.min(least.get(v)!, dot(n, mean.get(v)!)));
  }
  yield;
  return { mean, least };
}

const normals = (at: (v: number) => Vec3, tris: readonly number[]): Array<Vec3 | null> => {
  const out: Array<Vec3 | null> = [];
  for (let t = 0; t < tris.length; t += 3) {
    const n = cross(sub(at(tris[t + 1]), at(tris[t])), sub(at(tris[t + 2]), at(tris[t])));
    const long = Math.hypot(...n);
    out.push(long > 1e-9 ? [n[0] / long, n[1] / long, n[2] / long] : null);
  }
  return out;
};

/** A closed piece made larger by what lay outside of it before its triangles were merged. `out`: 1, or -1 for one inside out. */
export function* swollenSteps(at: (v: number) => Vec3, vertex: (p: Vec3) => number, { tris, rise, sink }: Thin, out: 1 | -1): Generator<void, number[], void> {
  const by = out > 0 ? rise : sink;
  if (by.size === 0) return tris;
  const { mean, least } = yield* facingSteps(at, tris, Array.from({ length: tris.length / 3 }, (_, t) => t), normals(at, tris));
  const moved = new Map<number, number>();
  for (const [v, far] of by) {
    const p = at(v), m = mean.get(v), long = out * (far + GRID) / Math.max(least.get(v) ?? 1, THORN);
    if (m !== undefined) moved.set(v, vertex([p[0] + m[0] * long, p[1] + m[1] * long, p[2] + m[2] * long]));
  }
  const all: number[] = [];
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]].map((v) => moved.get(v) ?? v);
    if (a !== b && b !== c && c !== a) all.push(a, b, c);
  }
  return all;
}

/**
 * The connected piece (three vertices a triangle) as closed sheets. `at`: where a vertex is; `vertex`: the vertex at a place.
 * `each` gets the triangles of one sheet; `alone` gets what cannot be a part of any, for a prism from so far before it to so far behind.
 */
export function* sheetSteps(
  at: (v: number) => Vec3, vertex: (p: Vec3) => number, { tris: piece, rise, sink }: Thin, depth: number,
  each: (tris: readonly number[]) => void, alone: (a: number, b: number, c: number, before: number, behind: number) => void,
): Generator<void, void, void> {
  /** How far the surface that was lies before and behind a vertex, and the thickness with it. */
  const ahead = (v: number): number => (rise.has(v) ? rise.get(v)! + GRID : 0);
  const aback = (v: number): number => depth + (sink.has(v) ? sink.get(v)! + GRID : 0);
  const count = piece.length / 3;
  const faces = normals(at, piece);
  /** The triangle a directed edge belongs to; -1: more than one. */
  const edges = new Map<number, number>();
  for (let t = 0; t < count; t++) {
    if ((t & (STEP - 1)) === STEP - 1) yield;
    const [a, b, c] = [piece[t * 3], piece[t * 3 + 1], piece[t * 3 + 2]];
    for (const k of [a * EDGE_KEY + b, b * EDGE_KEY + c, c * EDGE_KEY + a]) edges.set(k, edges.has(k) ? -1 : t);
  }
  /** The triangle over the edge a, b of one that runs so; -1: a free edge, a fold, or more than two faces. */
  const over = (t: number, a: number, b: number): number => {
    const o = edges.get(b * EDGE_KEY + a) ?? -1;
    if (o < 0 || edges.get(a * EDGE_KEY + b) !== t) return -1;
    const [n, m] = [faces[t], faces[o]];
    return n !== null && m !== null && dot(n, m) > FOLD ? o : -1;
  };

  const sheet = new Int32Array(count).fill(-1);
  const queue: number[] = [];
  let work = 0;
  for (let first = 0; first < count; first++) {
    if (sheet[first] >= 0 || faces[first] === null) continue;
    queue.length = 0;
    queue.push(first);
    sheet[first] = first;
    for (let i = 0; i < queue.length; i++) {
      if ((++work & (STEP - 1)) === 0) yield;
      const t = queue[i];
      for (let k = 0; k < 3; k++) {
        const o = over(t, piece[t * 3 + k], piece[t * 3 + (k + 1) % 3]);
        if (o >= 0 && sheet[o] < 0) {
          sheet[o] = first;
          queue.push(o);
        }
      }
    }
    const { mean, least } = yield* facingSteps(at, piece, queue, faces);
    const front = new Map<number, number>(), back = new Map<number, number>();
    const kept = queue.filter((t) => {
      const is = [0, 1, 2].every((k) => least.get(piece[t * 3 + k])! >= ONE_WAY);
      if (!is) {
        sheet[t] = count;
        const [a, b, c] = [piece[t * 3], piece[t * 3 + 1], piece[t * 3 + 2]];
        alone(a, b, c, Math.max(ahead(a), ahead(b), ahead(c)), Math.max(aback(a), aback(b), aback(c)));
      }
      return is;
    });
    /** The vertex so far along where its faces look. */
    const moved = (known: Map<number, number>, v: number, far: number): number => {
      let b = known.get(v);
      if (b === undefined) {
        const p = at(v), m = mean.get(v)!, by = far / least.get(v)!;
        known.set(v, (b = far === 0 ? v : vertex([p[0] + m[0] * by, p[1] + m[1] * by, p[2] + m[2] * by])));
      }
      return b;
    };
    const out: number[] = [];
    const add = (a: number, b: number, c: number): void => {
      if (a !== b && b !== c && c !== a) out.push(a, b, c);
    };
    for (const t of kept) {
      if ((++work & (STEP - 1)) === 0) yield;
      const is = [piece[t * 3], piece[t * 3 + 1], piece[t * 3 + 2]];
      const v = is.map((x) => moved(front, x, ahead(x))), w = is.map((x) => moved(back, x, -aback(x)));
      add(v[0], v[1], v[2]);
      add(w[0], w[2], w[1]);
      for (let k = 0; k < 3; k++) {
        const [a, b] = [k, (k + 1) % 3];
        const o = over(t, is[a], is[b]);
        if (o >= 0 && sheet[o] === first) continue;
        add(v[a], w[a], w[b]);
        add(v[a], w[b], v[b]);
      }
    }
    if (out.length > 0) each(out);
  }
}
