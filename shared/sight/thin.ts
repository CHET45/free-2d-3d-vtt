// The same surface in fewer triangles, for a scene whose sight geometry is over its budget (engine/sight.ts): a wall laid of
// a thousand squares hides what one square does. A vertex goes into a neighbour of its own (a half-edge collapse), so what
// is left stands on the surface as it was, no two triangles come apart, and no hole opens. A free edge and a sharp one are
// kept to `EDGE`, whatever the rest may give way: the pieces that meet there must not part. How far the surface that was
// lies before and behind what is left goes with it: made thicker by that, it hides all it hid (solids.ts). Pure.

import type { Vec3 } from '../model.ts';
import { cross, dot, sub } from '../objects/polytope.ts';

/** How far a free or sharp edge may leave its line, metres. */
const EDGE = 0.001;
/** An edge is sharp when its faces turn from one another farther than this: the cosine. */
const SHARP = 0.5;
/** The normal of a triangle turns no farther than this when a corner of it moves: the cosine. */
const TURN = 0.9;
/** The faces round a vertex are one plane: the cosine. */
const ONE_PLANE = 1 - 1e-12;
/** Rounds over the vertices at most: each round takes out one of every few. */
const ROUNDS = 40;
/** Between two steps, vertices. */
const STEP = 2048;

/** A step round `n` things that comes to each of them once, and to neighbours long after one another. */
function stride(n: number): number {
  const common = (a: number, b: number): number => (b === 0 ? a : common(b, a % b));
  let step = Math.max(1, Math.floor(n * 0.618));
  while (common(n, step) !== 1) step++;
  return step;
}

const length = (v: Vec3): number => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);

/** The triangles left, and at their vertices how far the surface that was may lie before them (`rise`) and behind (`sink`), metres; absent: not at all. */
export interface Thin { tris: number[]; rise: Map<number, number>; sink: Map<number, number> }

/**
 * The triangles of one connected piece (three vertices each) with those merged that lie within `most` metres of one surface.
 * `place`: where a vertex is. A vertex where more than one sheet meets stays.
 */
export function* thinSteps(place: (v: number) => Vec3, piece: readonly number[], most: number): Generator<void, Thin, void> {
  // the vertices of the piece by their number in it: the work below asks for each some hundred times
  const names: number[] = [], points: Vec3[] = [], round: number[][] = [];
  const own = new Map<number, number>();
  const tris = Int32Array.from(piece, (name, i) => {
    let v = own.get(name);
    if (v === undefined) {
      own.set(name, (v = names.push(name) - 1));
      points.push(place(name));
      round.push([]);
    }
    round[v].push(Math.floor(i / 3));
    return v;
  });
  const at = (v: number): Vec3 => points[v];
  const count = tris.length / 3;
  const gone = new Uint8Array(count);
  /** How far the surface that was may lie before a triangle by now, how far behind, and from the free and sharp edges at a vertex. */
  const before = new Float32Array(count), behind = new Float32Array(count);
  const edgeOff = new Float32Array(names.length), left = new Uint8Array(names.length).fill(1);
  const has = (t: number, v: number): boolean => tris[t * 3] === v || tris[t * 3 + 1] === v || tris[t * 3 + 2] === v;
  const normal = (a: Vec3, b: Vec3, c: Vec3): Vec3 | null => {
    const n = cross(sub(b, a), sub(c, a));
    const long = length(n);
    return long > 1e-9 ? [n[0] / long, n[1] / long, n[2] / long] : null;
  };

  /** How far a point is from a triangle. */
  const nearest = (p: Vec3, a: Vec3, b: Vec3, c: Vec3, n: Vec3): number => {
    const corners = [a, b, c];
    let inside = true, best = Infinity;
    for (let k = 0; k < 3; k++) {
      const [s, e] = [corners[k], corners[(k + 1) % 3]];
      const along = sub(e, s), from = sub(p, s);
      if (dot(cross(along, from), n) < 0) inside = false;
      const share = Math.min(1, Math.max(0, dot(from, along) / dot(along, along)));
      best = Math.min(best, length([from[0] - along[0] * share, from[1] - along[1] * share, from[2] - along[2] * share]));
    }
    return inside ? Math.abs(dot(sub(p, a), n)) : best;
  };

  /**
   * How far the triangles `was` round `p` lie at the most before those of `now` round `q`, and how far behind, both over
   * the same ring. Two such fans are farthest apart at `p` or where an edge of one runs over an edge of the other. `off`: how
   * far `p` is from the second, for a `p` beside it, on an edge that is not quite straight.
   */
  const apart = (p: Vec3, q: Vec3, off: number, rim: readonly Vec3[], was: ReadonlyArray<Vec3 | null>, now: ReadonlyArray<readonly [Vec3, Vec3, Vec3]>): [number, number] => {
    const up: Vec3 = [0, 0, 0];
    for (const n of was) if (n !== null) for (let k = 0; k < 3; k++) up[k] += n[k];
    const long = length(up);
    if (!(long > 1e-9)) return [Infinity, Infinity];
    for (let k = 0; k < 3; k++) up[k] /= long;
    const over = Math.abs(up[0]) < 0.6 ? cross(up, [1, 0, 0]) : cross(up, [0, 1, 0]);
    const e = length(over), x: Vec3 = [over[0] / e, over[1] / e, over[2] / e], y = cross(up, x);
    const flat = (v: Vec3): Vec3 => {
      const d = sub(v, p);
      return [dot(d, x), dot(d, y), dot(d, up)];
    };
    let far = 0, deep = 0, beside = true;
    const say = (h: number): void => {
      far = Math.max(far, h);
      deep = Math.max(deep, -h);
    };
    const to = flat(q), ends = rim.map(flat);
    for (const [a, b, c] of now) {
      const n = cross(sub(b, a), sub(c, a)), [u, v, w] = [flat(a), flat(b), flat(c)];
      const in2 = (s: Vec3, t: Vec3): boolean => s[0] * t[1] - s[1] * t[0] >= 0;
      if (!in2(u, v) || !in2(v, w) || !in2(w, u)) continue;
      beside = false;
      say(dot(n, sub(p, a)) / dot(n, up));
    }
    if (beside) [far, deep] = [off, off];
    for (const r of ends) for (const s of ends) {
      if (r === s) continue;
      // p + r·i crosses q + (s - q)·j, seen along `up`
      const d: Vec3 = sub(s, to), turn = r[0] * d[1] - r[1] * d[0];
      if (Math.abs(turn) < 1e-12) continue;
      const i = (to[0] * d[1] - to[1] * d[0]) / turn, j = (to[0] * r[1] - to[1] * r[0]) / turn;
      if (i > 0 && i < 1 && j > 0 && j < 1) say(r[2] * i - (to[2] + d[2] * j));
    }
    return [far, deep];
  };

  /** Puts a vertex into a neighbour; whether there was one to take it. */
  const collapse = (v: number): boolean => {
    const mine = round[v];
    // the way round: after `b` comes `c` in each triangle v, b, c
    const next = new Map<number, number>(), prior = new Map<number, number>();
    const old = mine.map((t) => normal(at(tris[t * 3]), at(tris[t * 3 + 1]), at(tris[t * 3 + 2])));
    const face = new Map<number, Vec3 | null>();
    for (const [i, t] of mine.entries()) {
      const k = tris[t * 3] === v ? 0 : tris[t * 3 + 1] === v ? 1 : 2;
      const b = tris[t * 3 + (k + 1) % 3], c = tris[t * 3 + (k + 2) % 3];
      if (next.has(b) || prior.has(c)) return false;
      next.set(b, c);
      prior.set(c, b);
      face.set(b, old[i]);
    }
    const open = [...next.keys()].filter((b) => !prior.has(b));
    if (open.length > 1) return false;
    const start = open[0] ?? next.keys().next().value!;
    const ring = [start];
    for (let b = next.get(start); b !== undefined && b !== start; b = next.get(b)) ring.push(b);
    if (ring.length !== next.size + open.length) return false;
    const free = open.length === 1;
    const sharp = ring.filter((b) => {
      const to = prior.get(b);
      if (to === undefined || !face.has(b)) return false;
      const [n, m] = [face.get(b)!, face.get(to)!];
      return n === null || m === null || dot(n, m) < SHARP;
    });
    // it goes only along the one edge it stands on; where edges meet, it stays
    const ends = free ? [ring[0], ring[ring.length - 1]] : sharp;
    if (free ? sharp.length > 0 : sharp.length !== 0 && sharp.length !== 2) return false;
    const p = at(v);
    let line = 0;
    if (ends.length > 0) {
      const [a, b] = ends.map(at);
      const along = sub(b, a), long = length(along);
      if (!(long > 1e-9) || dot(sub(p, a), sub(b, p)) < 0) return false;
      line = length(cross(sub(p, a), along)) / long + edgeOff[v];
      if (line > EDGE) return false;
    }
    let [ahead, aback] = [0, 0];
    for (const t of mine) [ahead, aback] = [Math.max(ahead, before[t]), Math.max(aback, behind[t])];
    const worst = Math.max(ahead, aback);
    if (worst >= most) return false;
    let best = -1, bestOff = Infinity, bestLong = Infinity;
    for (const u of ends.length > 0 ? ends : ring) {
      const q = at(u);
      let far = Infinity, long = 0, good = true;
      mine.forEach((t, i) => {
        if (!good || has(t, u)) return;
        const [a, b, c] = [0, 1, 2].map((k) => (tris[t * 3 + k] === v ? q : at(tris[t * 3 + k])));
        const n = normal(a, b, c), was = old[i];
        if (n === null || (was !== null && dot(n, was) < TURN)) {
          good = false;
          return;
        }
        far = Math.min(far, nearest(p, a, b, c, n));
        long = Math.max(long, length(sub(a, b)), length(sub(b, c)), length(sub(c, a)));
      });
      if (!good || worst + far > most) continue;
      // no neighbour but those of the edge itself may be shared, or two sheets would be pressed into one
      let shared = 0;
      const seen = new Set<number>();
      for (const t of round[u]) for (let k = 0; k < 3; k++) seen.add(tris[t * 3 + k]);
      for (const w of ring) if (w !== u && seen.has(w)) shared++;
      if (shared !== (free ? 1 : 2)) continue;
      if (far < bestOff - 1e-6 || (far < bestOff + 1e-6 && long < bestLong)) [best, bestOff, bestLong] = [u, far, long];
    }
    if (best < 0) return false;
    if (bestOff > 0 || !old.every((n) => n !== null && old[0] !== null && dot(n, old[0]) > ONE_PLANE)) {
      const q = at(best);
      const now = mine.filter((t) => !has(t, best)).map((t) => [0, 1, 2].map((k) => (tris[t * 3 + k] === v ? q : at(tris[t * 3 + k]))) as [Vec3, Vec3, Vec3]);
      const [far, deep] = apart(p, q, bestOff, ring.map(at), old, now);
      ahead += far;
      aback += deep;
      if (Math.max(ahead, aback) > most) return false;
    }
    for (const t of mine) {
      if (has(t, best)) {
        gone[t] = 1;
        for (let k = 0; k < 3; k++) {
          const w = tris[t * 3 + k];
          if (w !== v) round[w].splice(round[w].indexOf(t), 1);
        }
      } else {
        for (let k = 0; k < 3; k++) if (tris[t * 3 + k] === v) tris[t * 3 + k] = best;
        before[t] = ahead;
        behind[t] = aback;
        round[best].push(t);
      }
    }
    for (const u of ends) edgeOff[u] = Math.max(edgeOff[u], line);
    left[v] = 0;
    round[v] = [];
    return true;
  };

  let work = 0;
  let waiting = names.map((_, v) => v);
  for (let n = 0; n < ROUNDS && waiting.length > 0; n++) {
    const again = new Set<number>();
    // not one after the other as they lie: a row swept into its next vertex would hang whole on that one, and its ring be long
    const step = stride(waiting.length);
    for (let i = 0, k = 0; i < waiting.length; i++, k = (k + step) % waiting.length) {
      const v = waiting[k];
      if ((++work & (STEP - 1)) === 0) yield;
      if (left[v] === 0) continue;
      const near = new Set<number>();
      for (const t of round[v]) for (let k = 0; k < 3; k++) near.add(tris[t * 3 + k]);
      near.delete(v);
      if (collapse(v)) for (const w of near) again.add(w);
    }
    waiting = [...again];
  }
  const out: Thin = { tris: [], rise: new Map(), sink: new Map() };
  for (let t = 0; t < count; t++) {
    if (gone[t] !== 0) continue;
    for (let k = 0; k < 3; k++) {
      const v = names[tris[t * 3 + k]];
      out.tris.push(v);
      if (before[t] > 0) out.rise.set(v, Math.max(out.rise.get(v) ?? 0, before[t]));
      if (behind[t] > 0) out.sink.set(v, Math.max(out.sink.get(v) ?? 0, behind[t]));
    }
  }
  return out;
}
