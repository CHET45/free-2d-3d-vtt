// How a thing breaks by what it is made of: the convex cells a box falls into for each style of break, in the box's own
// frame, and the style a thing gets from what is known of it. Stone falls into irregular angular chunks of varied size
// with chips knocked off their corners; wood into planks and long splinters with slanted ends; glass into radial shards
// about the point of the blow; sheet metal into a few torn parts that stay bent on what still stands; cardboard into
// the flaps of its sides and a few crumpled bits. Pure and deterministic for a random source.

import type { PartMat, ShapePart, ShapeSpec, Vec3 } from '../model.ts';
import type { Poly } from './polytope.ts';
import { add, boxPoly, centroidOf, cross, dot, faceNormal, fitsPiece, norm, scale, splitPoly, sub, thinnest, volumeOf, wellShaped, widthAlong } from './polytope.ts';

export type BreakStyle = 'stone' | 'wood' | 'glass' | 'metal' | 'card';
export const BREAK_STYLES: readonly BreakStyle[] = ['stone', 'wood', 'glass', 'metal', 'card'];
export const isBreakStyle = (v: unknown): v is BreakStyle => typeof v === 'string' && (BREAK_STYLES as readonly string[]).includes(v);

/** What a cell is in the wreck: it decides how the piece comes to rest. */
export type CellRole = 'chunk' | 'chip' | 'plank' | 'splinter' | 'shard' | 'base' | 'bent' | 'scrap' | 'flap' | 'crumple';

/** A turn of a piece about an axis through a point, radians, right-handed: how a torn part bends on what stands. */
export interface Hinge { at: Vec3; axis: Vec3; angle: number }

export interface Cell {
  poly: Poly;
  role: CellRole;
  /** Turns applied in order instead of a fall: the piece stays where it was, bent or leaning. Own frame of the box. */
  hinges?: Hinge[];
  /** It takes the second colour of the wreck: fresh break, inner side. */
  inner?: boolean;
}

export interface ShatterInput {
  style: BreakStyle;
  half: Vec3;
  /** Where the blow lands, own frame. */
  hit: Vec3;
  /** The way the blow goes, own frame, horizontal unit (from the blow towards the thing). */
  dir: Vec3;
  rand: () => number;
  /** How many cells at most. */
  count: number;
}

const AXES: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const UP: Vec3 = [0, 1, 0];

/** A rough size of a box, metres: the diagonal of its largest side. */
function sizeOf(half: Vec3): number {
  const [a, b] = [...half].sort((x, y) => y - x);
  return Math.sqrt(4 * a * b);
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The default number of pieces of a box of these half sizes for a style. */
export function defaultPieces(style: BreakStyle, half: Vec3): number {
  const s = sizeOf(half);
  switch (style) {
    case 'stone': return clamp(Math.round(7 + 7 * s), 9, 24);
    // a bulky wooden thing is hollow: its sides fall into boards
    case 'wood': return 2 * Math.min(...half) > 0.25 ? clamp(Math.round(14 + 10 * s), 18, 30) : clamp(Math.round(9 + 10 * s), 12, 26);
    case 'glass': return clamp(Math.round(13 + 6 * s), 14, 28);
    case 'metal': return 2 * Math.min(...half) > 0.3 ? 9 : clamp(Math.round(3 + 1.5 * s), 4, 7);
    case 'card': return clamp(Math.round(9 + 3 * s), 9, 16);
  }
}

function randomUnit(rand: () => number): Vec3 {
  const z = 2 * rand() - 1;
  const a = 2 * Math.PI * rand();
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * Math.cos(a), z, r * Math.sin(a)];
}

/** An index picked with chances by weight. */
function pick(weights: number[], rand: () => number): number {
  const total = weights.reduce((s, w) => s + w, 0);
  let x = rand() * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i];
    if (x <= 0) return i;
  }
  return weights.length - 1;
}

interface SplitRule {
  /** Neither side has less than this share of the volume. */
  minFrac: number;
  /** The test each side must pass besides the limits of a piece. */
  ok: (p: Poly) => boolean;
}

/** Both sides of a cut when each fits a piece and passes the rule; else null. */
function trySplit(poly: Poly, n: Vec3, d: number, rule: SplitRule): [Poly, Poly] | null {
  const [a, b] = splitPoly(poly, n, d);
  if (a === null || b === null || !fitsPiece(a) || !fitsPiece(b) || !wellShaped(a) || !wellShaped(b)) return null;
  const v = volumeOf(poly);
  if (Math.min(volumeOf(a), volumeOf(b)) < rule.minFrac * v) return null;
  if (!rule.ok(a) || !rule.ok(b)) return null;
  return [a, b];
}

const thickAtLeast = (w: number) => (p: Poly) => thinnest(p) >= w;

/** A plane through a point: [n, d]. */
const through = (n: Vec3, at: Vec3): [Vec3, number] => [n, dot(n, at)];

/** Cuts a corner off a solid: the tip of the vertex `at` by a plane `depth` (share of the way to the centroid) in. */
function chipOff(poly: Poly, at: Vec3, depth: number, jitter: Vec3, minThick: number): { chip: Poly; rest: Poly } | null {
  const c = centroidOf(poly);
  const n = norm(add(norm(sub(at, c)), jitter));
  const span = dot(n, at) - dot(n, c);
  if (span <= 1e-4) return null;
  const [rest, chip] = splitPoly(poly, n, dot(n, at) - span * depth);
  if (rest === null || chip === null || !fitsPiece(rest) || !fitsPiece(chip) || !wellShaped(rest) || !wellShaped(chip)) return null;
  if (thinnest(chip) < minThick || volumeOf(chip) * 2.5 > volumeOf(rest)) return null;
  return { chip, rest };
}

// ── stone, concrete, plaster ─────────────────────────────────────────────────

function stone(i: ShatterInput): Cell[] {
  const { half, hit, rand } = i;
  const box = boxPoly(half);
  const reach = Math.max(...half);
  const minThick = clamp(0.3 * 2 * Math.min(...half), 0.012, 0.06);
  const chunks = i.count <= 6 ? i.count : Math.round(i.count * 0.62);
  const cells: Poly[] = [box];
  const rule: SplitRule = { minFrac: 0.16, ok: thickAtLeast(minThick) };
  // more and smaller pieces near the blow
  const weight = (p: Poly) => volumeOf(p) * (1 + 3 * Math.exp(-Math.hypot(...sub(centroidOf(p), hit)) / (0.5 * reach)));
  for (let tries = 0; cells.length < chunks && tries < chunks * 40; tries++) {
    const k = pick(cells.map(weight), rand);
    const p = cells[k];
    const c = centroidOf(p);
    const n = randomUnit(rand);
    const at: Vec3 = [0, 1, 2].map((a) => c[a] + (rand() - 0.5) * 0.4 * widthAlong(p, AXES[a])) as Vec3;
    const parts = trySplit(p, ...through(n, at), rule);
    if (parts) cells.splice(k, 1, ...parts);
  }
  const out: Cell[] = cells.map((poly) => ({ poly, role: 'chunk' }));
  // chips knocked off the corners, near the blow first
  const chipMin = Math.max(0.012, minThick * 0.5);
  for (let tries = 0; out.length < i.count && tries < (i.count - chunks) * 12 + 12; tries++) {
    const big = out.map((c) => (c.role === 'chunk' ? weight(c.poly) : 0));
    const k = pick(big, rand);
    const p = out[k].poly;
    const v = p.p[Math.floor(rand() * p.p.length)];
    const cut = chipOff(p, v, 0.18 + 0.22 * rand(), scale(randomUnit(rand), 0.35), chipMin);
    if (!cut) continue;
    out[k] = { poly: cut.rest, role: 'chunk' };
    out.push({ poly: cut.chip, role: 'chip', inner: rand() < 0.6 });
  }
  return out;
}

// ── wood ─────────────────────────────────────────────────────────────────────

/** The six sides of a hollow box, `w` thick, each with the axis across it. */
function shell(half: Vec3, w: number): Array<{ poly: Poly; thin: number }> {
  const [hx, hy, hz] = half;
  return [
    { poly: boxPoly([hx, w / 2, hz], [0, hy - w / 2, 0]), thin: 1 },
    { poly: boxPoly([hx, w / 2, hz], [0, -hy + w / 2, 0]), thin: 1 },
    { poly: boxPoly([hx, hy - w, w / 2], [0, 0, hz - w / 2]), thin: 2 },
    { poly: boxPoly([hx, hy - w, w / 2], [0, 0, -hz + w / 2]), thin: 2 },
    { poly: boxPoly([w / 2, hy - w, hz - w], [hx - w / 2, 0, 0]), thin: 0 },
    { poly: boxPoly([w / 2, hy - w, hz - w], [-hx + w / 2, 0, 0]), thin: 0 },
  ];
}

/** The axes of a piece by its extent: the grain (longest), its width, its thickness. */
function grainOf(p: Poly): [number, number, number] {
  const order = [0, 1, 2].sort((x, y) => widthAlong(p, AXES[y]) - widthAlong(p, AXES[x]));
  return [order[0], order[1], order[2]];
}

/**
 * Planks and splinters. A thin thing (a door, a board) is cut whole into boards along its grain; a bulky one (a crate,
 * a desk) is hollow: its sides are boards. Then boards break across the grain on a slant, so the ends come out pointed,
 * and splinters peel off along it.
 */
function wood(i: ShatterInput): Cell[] {
  const { half, rand } = i;
  const slice: SplitRule = { minFrac: 0.04, ok: thickAtLeast(0.008) };
  // a board of `poly` in `n` boards across `across`, its grain along `g`, the cuts tapering a little
  const boards = (poly: Poly, across: number, g: number, n: number): Poly[] => {
    let cells = [poly];
    const c = centroidOf(poly);
    const span = widthAlong(poly, AXES[across]);
    for (let k = 1; k < n; k++) {
      const at = -span / 2 + ((k + (rand() - 0.5) * 0.5) * span) / n;
      const nrm = norm(add(AXES[across], scale(AXES[g], (rand() - 0.5) * 0.08)));
      const point = add(c, scale(AXES[across], at));
      const next: Poly[] = [];
      for (const p of cells) {
        const parts = trySplit(p, ...through(nrm, point), slice);
        if (parts) next.push(...parts);
        else next.push(p);
      }
      cells = next;
    }
    return cells;
  };
  let cells: Poly[] = [];
  const budget = Math.max(2, Math.round(i.count * (2 * Math.min(...half) > 0.25 ? 0.85 : 0.7)));
  if (2 * Math.min(...half) > 0.25) {
    const walls = shell(half, clamp(0.1 * 2 * Math.min(...half), 0.025, 0.05));
    const area = walls.map((w) => {
      const [a, b] = [0, 1, 2].filter((x) => x !== w.thin);
      return widthAlong(w.poly, AXES[a]) * widthAlong(w.poly, AXES[b]);
    });
    const total = area.reduce((s, x) => s + x, 0);
    walls.forEach((w, k) => {
      const [g, across] = grainOf(w.poly);
      const n = clamp(Math.round((budget * area[k]) / total), 1, 5);
      cells.push(...boards(w.poly, across, g, n));
    });
  } else {
    // the grain runs along the longest side; of sides nearly as long, a level one
    const longest = Math.max(...half);
    const near = [0, 2, 1].filter((a) => half[a] >= 0.9 * longest);
    const g = near[Math.floor(rand() * near.length)];
    const [a, b] = [0, 1, 2].filter((x) => x !== g).sort((x, y) => half[y] - half[x]);
    cells = boards(boxPoly(half), a, g, clamp(Math.round((2 * half[a]) / (0.1 + 0.08 * rand())), 1, Math.max(1, Math.min(6, Math.floor(budget / 2)))));
    if (cells.length * 2 <= budget && 2 * half[b] > 0.12) cells = cells.flatMap((p) => boards(p, b, g, 2));
  }
  const lenOf = (p: Poly) => widthAlong(p, AXES[grainOf(p)[0]]);
  const widthOf = (p: Poly) => widthAlong(p, AXES[grainOf(p)[1]]);
  const minLen = clamp(0.12 * 2 * Math.max(...half), 0.06, 0.25);
  const out: Cell[] = cells.map((poly) => ({ poly, role: 'plank' }));
  for (let tries = 0; out.length < i.count && tries < i.count * 30; tries++) {
    const k = pick(out.map((c) => lenOf(c.poly) ** 2), rand);
    const p = out[k].poly;
    const [g, wa, ta] = grainOf(p);
    const eg = AXES[g];
    const len = widthAlong(p, eg);
    const c = centroidOf(p);
    const sign = rand() < 0.5 ? -1 : 1;
    const perp = norm(add(scale(AXES[wa], sign), scale(AXES[ta], (rand() - 0.5) * 0.3)));
    const across = Math.max(widthAlong(p, perp), 0.01);
    let parts: [Poly, Poly] | null;
    let peel = false;
    if (rand() < 0.4 && across > 0.04) {
      // a splinter peeled along the grain, tapering
      peel = true;
      const nrm = norm(add(perp, scale(eg, (rand() - 0.5) * 0.12)));
      const lo = Math.min(...p.p.map((q) => dot(nrm, q)));
      parts = trySplit(p, nrm, lo + across * (0.25 + 0.15 * rand()), slice);
    } else {
      // a break across the grain, slanted: the ends come out pointed
      const maxTilt = Math.atan((0.6 * len) / across);
      const tilt = Math.min(maxTilt, (35 + 30 * rand()) * (Math.PI / 180));
      const nrm = norm(add(scale(eg, Math.cos(tilt)), scale(perp, Math.sin(tilt))));
      const at = add(c, scale(eg, (rand() - 0.5) * 0.5 * len));
      parts = trySplit(p, ...through(nrm, at), { minFrac: 0.12, ok: (q) => thinnest(q) >= 0.006 && lenOf(q) >= minLen });
    }
    if (!parts) continue;
    out.splice(k, 1, ...parts.map((q): Cell => ({ poly: q, role: 'plank', inner: peel && rand() < 0.5 })));
  }
  for (const c of out) if (lenOf(c.poly) >= 4 * widthOf(c.poly)) c.role = 'splinter';
  return out;
}

// ── glass ────────────────────────────────────────────────────────────────────

function glass(i: ShatterInput): Cell[] {
  const { half, rand } = i;
  const t = half.indexOf(Math.min(...half));
  const [u, v] = [0, 1, 2].filter((x) => x !== t);
  const eu = AXES[u];
  const ev = AXES[v];
  const h: Vec3 = [0, 0, 0];
  h[u] = clamp(i.hit[u], -0.75 * half[u], 0.75 * half[u]);
  h[v] = clamp(i.hit[v], -0.75 * half[v], 0.75 * half[v]);
  const reach = Math.max(...[-1, 1].flatMap((su) => [-1, 1].map((sv) => Math.hypot(su * half[u] - h[u], sv * half[v] - h[v]))));
  const inPlane = (p: Poly) => {
    for (const face of p.f) {
      const n = faceNormal(p, face).n;
      if (Math.abs(n[t]) > 0.9) continue;
      if (widthAlong(p, n) < 0.02) return false;
    }
    return true;
  };
  const rule: SplitRule = { minFrac: 0.03, ok: inPlane };
  const rings = i.count >= 18 ? 2 : 1;
  const k = clamp(Math.round(i.count / (rings + 1)), 5, 10);
  const step = (2 * Math.PI) / k;
  const a0 = rand() * step;
  const angles = Array.from({ length: k }, (_, n) => a0 + n * step + (rand() - 0.5) * 0.6 * step);
  const ray = (a: number): Vec3 => add(scale(eu, Math.cos(a)), scale(ev, Math.sin(a)));
  const side = (a: number): Vec3 => add(scale(eu, -Math.sin(a)), scale(ev, Math.cos(a)));
  const radii = rings === 2 ? [0.14 + 0.08 * rand(), 0.4 + 0.15 * rand()] : [0.25 + 0.15 * rand()];
  const out: Cell[] = [];
  const box = boxPoly(half);
  for (let n = 0; n < k; n++) {
    const a = angles[n];
    const b = n + 1 < k ? angles[n + 1] : angles[0] + 2 * Math.PI;
    const [, left] = splitPoly(box, side(a), dot(side(a), h));
    if (left === null) continue;
    let [wedge] = splitPoly(left, side(b), dot(side(b), h));
    if (wedge === null || !fitsPiece(wedge)) continue;
    for (const r of radii) {
      const mid = (a + b) / 2 + (rand() - 0.5) * 0.4 * (b - a);
      const nrm = ray(mid);
      const parts = trySplit(wedge, nrm, dot(nrm, h) + r * reach * (0.85 + 0.3 * rand()), rule);
      if (!parts) continue;
      out.push({ poly: parts[0], role: 'shard' });
      wedge = parts[1];
    }
    // a long outer shard cracks once more
    if (widthAlong(wedge, ray((a + b) / 2)) > 0.6 * reach && out.length + 2 + (k - n - 1) * (radii.length + 1) <= i.count) {
      const c = centroidOf(wedge);
      const parts = trySplit(wedge, ...through(norm(add(side((a + b) / 2), scale(ray((a + b) / 2), (rand() - 0.5) * 0.6))), c), rule);
      if (parts) {
        out.push({ poly: parts[0], role: 'shard' });
        wedge = parts[1];
      }
    }
    out.push({ poly: wedge, role: 'shard' });
  }
  return out;
}

// ── sheet metal, steel racks and doors ───────────────────────────────────────

/** The point of a solid on a plane that lies furthest along `dir`. */
function edgeAt(p: Poly, n: Vec3, d: number, dir: Vec3): Vec3 {
  const l = Math.hypot(...n);
  let best: Vec3 | null = null;
  for (const q of p.p) {
    if (Math.abs(dot(n, q) - d) / l > 1e-6) continue;
    if (best === null || dot(q, dir) > dot(best, dir)) best = q;
  }
  return best ?? centroidOf(p);
}

/** The turn of `angle` or `-angle` about the axis that moves the middle of `p` further along `want`. */
function towards(p: Poly, at: Vec3, axis: Vec3, angle: number, want: Vec3): Hinge {
  const c = sub(centroidOf(p), at);
  const moved = (s: number) => dot(rotateAbout(c, axis, s * angle), want);
  return { at, axis, angle: moved(1) >= moved(-1) ? angle : -angle };
}

/**
 * A bulky steel thing (a rack, a cage, a cabinet) is a box of sheets: the side that took the blow tears across and its
 * upper part bends in, the top sags in, the other sides bulge out a little, the bottom stays; a scrap or two tear off.
 */
function metalBox(i: ShatterInput): Cell[] {
  const { half, rand } = i;
  const dir = Math.hypot(...i.dir) > 1e-6 ? norm(i.dir) : ([0, 0, 1] as Vec3);
  const walls = shell(half, clamp(0.03 * 2 * Math.min(...half), 0.012, 0.035));
  const rule: SplitRule = { minFrac: 0.2, ok: thickAtLeast(0.004) };
  const out: Cell[] = [];
  // the side the blow meets: its outward normal against the blow
  const outward = (k: number): Vec3 => {
    const c = centroidOf(walls[k].poly);
    const n: Vec3 = [0, 0, 0];
    n[walls[k].thin] = Math.sign(c[walls[k].thin]) || 1;
    return n;
  };
  let hit = 2;
  for (let k = 3; k < 6; k++) if (dot(outward(k), dir) < dot(outward(hit), dir)) hit = k;
  walls.forEach((w, k) => {
    if (k === 1) {
      out.push({ poly: w.poly, role: 'base', hinges: [] });
      return;
    }
    if (k === 0) {
      // the top sags in about its edge furthest from the blow
      const at = w.poly.p.reduce((m, q) => (dot(q, dir) > dot(m, dir) ? q : m));
      out.push({ poly: w.poly, role: 'bent', hinges: [towards(w.poly, at, norm(cross(UP, dir)), 0.25 + 0.35 * rand(), [0, -1, 0])] });
      return;
    }
    const n = outward(k);
    const along = norm(cross(UP, n));
    if (k === hit) {
      // torn across, the upper part bent in
      for (let tries = 0; tries < 12; tries++) {
        const tn = norm(add(UP, scale(along, (rand() - 0.5) * 0.6)));
        const d = dot(tn, [0, -half[1] + 2 * half[1] * (0.35 + 0.25 * rand()), 0]);
        const parts = trySplit(w.poly, tn, d, rule);
        if (!parts) continue;
        const at = edgeAt(parts[1], tn, d, scale(n, -1));
        out.push({ poly: parts[0], role: 'base', hinges: [] });
        out.push({ poly: parts[1], role: 'bent', hinges: [towards(parts[1], at, along, 0.4 + 0.5 * rand(), scale(n, -1))] });
        return;
      }
    }
    // a side bulges out a little about its outer bottom edge
    const low = Math.min(...w.poly.p.map((q) => q[1]));
    const foot = w.poly.p.filter((q) => q[1] <= low + 1e-6).reduce((m, q) => (dot(q, n) > dot(m, n) ? q : m));
    out.push({ poly: w.poly, role: 'base', hinges: [towards(w.poly, foot, along, 0.03 + 0.06 * rand(), n)] });
  });
  // scraps torn off what was hit
  for (let tries = 0, scraps = 0; out.length < i.count && scraps < 2 && tries < 16; tries++) {
    const k = out.findIndex((c) => c.role === 'bent' && c.poly !== walls[0].poly);
    if (k < 0) break;
    const p = out[k].poly;
    const cut = chipOff(p, p.p[Math.floor(rand() * p.p.length)], 0.1 + 0.12 * rand(), scale(randomUnit(rand), 0.3), 0.004);
    if (!cut) continue;
    out[k] = { ...out[k], poly: cut.rest };
    out.push({ poly: cut.chip, role: 'scrap', inner: true });
    scraps++;
  }
  return out;
}

function metal(i: ShatterInput): Cell[] {
  const { half, rand } = i;
  if (2 * Math.min(...half) > 0.3) return metalBox(i);
  const box = boxPoly(half);
  const dir = Math.hypot(...i.dir) > 1e-6 ? norm(i.dir) : ([0, 0, 1] as Vec3);
  const bendAxis = norm(cross(UP, dir));
  const rule: SplitRule = { minFrac: 0.15, ok: thickAtLeast(0.004) };
  const tall = half[1] >= 0.8 * Math.max(half[0], half[2]);
  const out: Cell[] = [];
  let base: Poly | null = null;
  const tilt = (n: Vec3, k: number) => norm(add(n, scale(randomUnit(rand), k)));
  if (tall) {
    for (let tries = 0; tries < 12 && base === null; tries++) {
      const hor = norm([rand() - 0.5, 0, rand() - 0.5]);
      const n = norm(add(UP, scale(hor, 0.15 + 0.25 * rand())));
      const d = dot(n, [0, -half[1] + 2 * half[1] * (0.4 + 0.2 * rand()), 0]);
      const parts = trySplit(box, n, d, rule);
      if (!parts) continue;
      base = parts[0];
      let flaps = [parts[1]];
      // a wide top tears in two flaps
      const w = half[0] >= half[2] ? 0 : 2;
      if (i.count >= 5 && half[w] > 0.3) {
        const cut = trySplit(parts[1], ...through(tilt(AXES[w], 0.2), [(rand() - 0.5) * half[0] * 0.6, 0, (rand() - 0.5) * half[2] * 0.6]), rule);
        if (cut) flaps = cut;
      }
      for (const f of flaps) out.push({ poly: f, role: 'bent', hinges: [{ at: edgeAt(f, n, d, dir), axis: bendAxis, angle: 0.35 + 0.55 * rand() }] });
    }
  } else {
    const w = half[0] >= half[2] ? 0 : 2;
    for (let tries = 0; tries < 12 && base === null; tries++) {
      const n = tilt(AXES[w], 0.25);
      const d = dot(n, [(-half[0] + 2 * half[0] * (0.35 + 0.3 * rand())) * (w === 0 ? 1 : 0), 0, (-half[2] + 2 * half[2] * (0.35 + 0.3 * rand())) * (w === 2 ? 1 : 0)]);
      const parts = trySplit(box, n, d, rule);
      if (!parts) continue;
      const [lo, hi] = parts;
      const big = volumeOf(lo) >= volumeOf(hi);
      base = big ? lo : hi;
      const free = big ? hi : lo;
      // the free part swings about the upright tear line, away from the blow
      const at = edgeAt(free, n, d, dir);
      const angle = 0.3 + 0.5 * rand();
      const c = sub(centroidOf(free), at);
      const swung = (s: number) => dot(rotateAbout(c, UP, s * angle), dir);
      out.push({ poly: free, role: 'bent', hinges: [{ at, axis: UP, angle: swung(1) >= swung(-1) ? angle : -angle }] });
    }
  }
  if (base === null) base = box;
  // scraps torn off the edge of the tear
  let scraps = 0;
  for (let tries = 0; out.length + 1 < i.count && scraps < 3 && tries < 20; tries++) {
    const v = base.p[Math.floor(rand() * base.p.length)];
    const cut = chipOff(base, v, 0.08 + 0.1 * rand(), scale(randomUnit(rand), 0.3), 0.004);
    if (!cut) continue;
    base = cut.rest;
    out.push({ poly: cut.chip, role: 'scrap', inner: true });
    scraps++;
  }
  // what stands leans a little away from the blow, and the bent parts with it
  const low = Math.min(...base.p.map((q) => q[1]));
  const foot = base.p.filter((q) => q[1] <= low + 1e-6).reduce((m, q) => (dot(q, dir) > dot(m, dir) ? q : m));
  const lean: Hinge = { at: foot, axis: bendAxis, angle: 0.03 + 0.04 * rand() };
  for (const c of out) if (c.role === 'bent') c.hinges = [...(c.hinges ?? []), lean];
  out.unshift({ poly: base, role: 'base', hinges: [lean] });
  return out;
}

/** A vector turned about a unit axis by an angle (Rodrigues). */
export function rotateAbout(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = axis;
  const kv = cross(k, v);
  const kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}

// ── cardboard ────────────────────────────────────────────────────────────────

function card(i: ShatterInput): Cell[] {
  const { half, rand } = i;
  const w = clamp(0.15 * 2 * Math.min(...half), 0.006, 0.02);
  const walls = shell(half, w);
  const rule: SplitRule = { minFrac: 0.15, ok: thickAtLeast(w * 0.5) };
  const out: Cell[] = [];
  const budget = Math.max(6, i.count - 2);
  walls.forEach((wall, idx) => {
    const flaps = [wall.poly];
    // room for more flaps of this side while every side after it keeps one
    const room = budget - out.length - (walls.length - idx - 1) - 1;
    const want = Math.min(room, 1 + Math.floor(rand() * 2));
    const [a, b] = [0, 1, 2].filter((x) => x !== wall.thin);
    for (let n = 0; n < want; n++) {
      const k = flaps.length - 1;
      const ang = 2 * Math.PI * rand();
      const nrm = norm(add(scale(AXES[a], Math.cos(ang)), scale(AXES[b], Math.sin(ang))));
      const parts = trySplit(flaps[k], ...through(nrm, centroidOf(flaps[k])), rule);
      if (parts) flaps.splice(k, 1, ...parts);
    }
    for (const f of flaps) out.push({ poly: f, role: 'flap' });
  });
  // a few flaps crumple: torn again, they rest askew
  for (let tries = 0; out.length < i.count && tries < 20; tries++) {
    const k = Math.floor(rand() * out.length);
    const p = out[k].poly;
    const parts = trySplit(p, ...through(randomUnit(rand), centroidOf(p)), { minFrac: 0.2, ok: thickAtLeast(w * 0.5) });
    if (!parts) continue;
    out.splice(k, 1, { poly: parts[0], role: 'crumple', inner: true }, { poly: parts[1], role: 'crumple' });
  }
  return out;
}

/** The cells of a box broken in a style. */
export function shatterCells(i: ShatterInput): Cell[] {
  switch (i.style) {
    case 'stone': return stone(i);
    case 'wood': return wood(i);
    case 'glass': return glass(i);
    case 'metal': return metal(i);
    case 'card': return card(i);
  }
}

// ── the style of a thing ─────────────────────────────────────────────────────

/** What is known of a thing: its name and line, the share of its parts by material, its colours. */
export interface StyleHint { name?: string; note?: string; mats?: Array<{ mat: PartMat; w: number }>; colors?: string[] }

/** Word stems at the start of a word, in the order they are tried: names of things are looked at, none of this is shown. */
const WORDS: Array<[BreakStyle, string[]]> = [
  ['glass', ['стекл', 'стёкл', 'окн', 'окош', 'витрин', 'зеркал', 'аквариум', 'glass', 'window', 'mirror']], // lang: as is
  ['card', ['картон', 'коробк', 'коробоч', 'бумаг', 'бумаж', 'carton', 'cardboard', 'paper']], // lang: as is
  ['metal', ['стал', 'желез', 'металл', 'жест', 'чугун', 'клетк', 'клеть', 'решёт', 'решет', 'сетк', 'сетч', 'стеллаж', 'шкаф', 'сейф', 'бак', // lang: as is
    'контейнер', 'автомат', 'фонар', 'бочк', 'бочон', 'машин', 'автомоб', 'люльк', 'рельс', 'труб', 'steel', 'iron', 'metal', 'cage', 'rack', // lang: as is
    'locker', 'barrel', 'dumpster', 'lamp', 'vending']],
  ['wood', ['дерев', 'доск', 'дощат', 'ящик', 'поддон', 'паллет', 'скамь', 'скамей', 'лавк', 'парт', 'стол', 'стул', 'табурет', 'бревн', 'фанер', // lang: as is
    'wood', 'crate', 'pallet', 'plank', 'bench', 'desk', 'chair', 'table']],
  ['stone', ['бетон', 'камен', 'камн', 'кирпич', 'плит', 'колонн', 'стату', 'алтар', 'штукатур', 'блок', 'гипс', 'мрамор', 'гранит', 'груз', // lang: as is
    'concrete', 'stone', 'brick', 'pillar', 'statue', 'slab', 'marble', 'plaster']],
];
/** Stems that would read as another word: «столб» is no table. */
const NOT: Record<string, RegExp> = { стол: /^столб/, парт: /^парти/, плит: /^плита газ/ }; // lang: as is

function byWords(text: string): BreakStyle | null {
  const words = text.toLowerCase().split(/[^a-zа-яё0-9-]+/).filter((w) => w.length > 0);
  for (const [style, stems] of WORDS) {
    for (const w of words) {
      for (const s of stems) if (w.startsWith(s) && !NOT[s]?.test(w)) return style;
    }
  }
  return null;
}

function hsl(color: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2;
  if (hi === lo) return [0, 0, l];
  const d = hi - lo;
  const s = l > 0.5 ? d / (2 - hi - lo) : d / (hi + lo);
  const h = hi === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : hi === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return [h, s, l];
}

/**
 * The style a thing breaks in when nobody chose one: the material of most of its parts (glass, metal), else the words
 * of its name, then of its line, else its first colour (brown: wood; dark and grey: metal), else stone.
 */
export function inferBreakStyle(hint: StyleHint): BreakStyle {
  const total = (hint.mats ?? []).reduce((s, m) => s + m.w, 0);
  const share = (mat: PartMat) => (total > 0 ? (hint.mats ?? []).filter((m) => m.mat === mat).reduce((s, m) => s + m.w, 0) / total : 0);
  if (share('glass') >= 0.4) return 'glass';
  const named = byWords(hint.name ?? '') ?? byWords(hint.note ?? '');
  if (named !== null) return named;
  if (share('metal') >= 0.5) return 'metal';
  const c = hsl(hint.colors?.[0] ?? '');
  if (c !== null) {
    const [h, s, l] = c;
    if (h >= 15 && h <= 48 && s >= 0.2 && l >= 0.15 && l <= 0.65) return 'wood';
    if (s < 0.2 && l < 0.3) return 'metal';
  }
  return 'stone';
}

/** The colour of the fresh break of a style: lighter stone and wood, darker metal and cardboard, the same glass. */
export function innerColor(style: BreakStyle, color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  const k = style === 'stone' ? 1.18 : style === 'wood' ? 1.22 : style === 'glass' ? 1 : 0.78;
  const ch = (x: number) => Math.min(255, Math.round(x * k)).toString(16).padStart(2, '0');
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

/** The volume of a part of a drawn shape: its weight among the materials. */
export function partWeight(p: ShapePart): number {
  if (p.kind === 'box') return p.size[0] * p.size[1] * p.size[2];
  if (p.kind === 'cyl') return Math.PI * ((p.r + (p.top ?? p.r)) / 2) ** 2 * p.h;
  return (4 / 3) * Math.PI * p.r ** 3;
}

/** Colours by weight, heaviest first, each once; at most 8. */
export function byWeight(list: Array<{ color: string; w: number }>): string[] {
  const sum = new Map<string, number>();
  for (const x of list) sum.set(x.color, (sum.get(x.color) ?? 0) + x.w);
  const out = [...sum.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, 8);
  return out.length > 0 ? out : ['#808080'];
}

/** A part of a thing as a break reads it: its colour, material and weight. */
export interface LookPart { color: string; mat: PartMat; w: number }

/** The colours and materials of a drawn shape, and its parts as a break reads them. */
export function shapeLook(shape: ShapeSpec): { colors: string[]; mats: Array<{ mat: PartMat; w: number }>; parts: LookPart[] } {
  let parts: LookPart[];
  if (shape.kind === 'parts') parts = shape.parts.map((p) => ({ color: p.color, mat: p.mat ?? 'matte', w: partWeight(p) }));
  else if (shape.kind === 'prism' || shape.kind === 'tube') parts = [{ color: shape.color, mat: shape.mat ?? 'matte', w: 1 }];
  else return { colors: [shape.color], mats: [], parts: [{ color: shape.color, mat: 'matte', w: 1 }] };
  return { colors: byWeight(parts), mats: parts.map((p) => ({ mat: p.mat, w: p.w })), parts };
}

/** The colours of a wreck: for steel or glass the colours of its steel or glass parts first, then the rest, by weight. */
export function colorsFor(style: BreakStyle, parts: readonly LookPart[]): string[] {
  const mat: PartMat | null = style === 'metal' ? 'metal' : style === 'glass' ? 'glass' : null;
  const first = mat === null ? [] : parts.filter((p) => p.mat === mat && p.w > 0);
  if (first.length === 0) return byWeight([...parts]);
  const lead = byWeight(first);
  return [...lead, ...byWeight([...parts]).filter((c) => !lead.includes(c))].slice(0, 8);
}

