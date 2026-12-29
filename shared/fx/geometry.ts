// Aim geometry, pure, so that aiming on a page and the cast on the server find the same figurines.
// Metres and radians; the ground plane is XZ.
import type { TargetSpec } from '../ability.ts';
import { STRAIGHT, withRise } from '../diagonal.ts';
import type { Vec3 } from '../model.ts';
import { FT } from '../units.ts';

export type ResolvedArea =
  | { shape: 'circle'; c: Vec3; r: number }
  /** `half`: half of the apex angle. */
  | { shape: 'cone'; apex: Vec3; dir: [number, number]; len: number; half: number }
  | { shape: 'line'; from: Vec3; dir: [number, number]; len: number; w: number }
  | { shape: 'rect'; c: Vec3; dir: [number, number]; len: number; w: number };

/** Closer than this on the ground, two places give no direction. */
const SAME_SPOT = 0.05;
/** Figurines more than 10 ft above or below a flat shape are on another level. */
const LEVEL = 3.05;

const copy = (v: Vec3): Vec3 => [v[0], v[1], v[2]];

/** Unit direction [x, z] on the ground from a to b; the facing `ry` when they are closer than 5 cm. The forward of a facing is (sin ry, cos ry). */
export function aimDir(a: Vec3, b: Vec3, ry: number): [number, number] {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const d = Math.hypot(dx, dz);
  return d < SAME_SPOT ? [Math.sin(ry), Math.cos(ry)] : [dx / d, dz / d];
}

/** The main length of a shape that has one: what a direction reaches. */
function reach(t: TargetSpec): number {
  const area = t.area ?? null;
  if (area === null) return 0;
  return area.shape === 'circle' ? area.radius : area.length;
}

/** The cast's point: the caster's feet (self), `raw` (the picked figurine's feet, or the ground point), the far end of the shape (direction). */
export function aimPoint(t: TargetSpec, caster: Vec3, raw: Vec3 | null, ry: number): Vec3 {
  if (t.kind === 'self') return copy(caster);
  if (t.kind !== 'direction') return copy(raw ?? caster);
  const d = aimDir(caster, raw ?? caster, ry);
  const len = reach(t) * FT;
  return [caster[0] + d[0] * len, caster[1], caster[2] + d[1] * len];
}

/** The aimed shape in the world, or null when the ability has no area. */
export function resolveArea(t: TargetSpec, caster: Vec3, point: Vec3, ry: number): ResolvedArea | null {
  const area = t.area ?? null;
  if (area === null) return null;
  switch (area.shape) {
    case 'circle':
      return { shape: 'circle', c: copy(t.kind === 'self' ? caster : point), r: area.radius * FT };
    case 'cone':
      return { shape: 'cone', apex: copy(caster), dir: aimDir(caster, point, ry), len: area.length * FT, half: (area.angle * Math.PI) / 360 };
    case 'line':
      return { shape: 'line', from: copy(caster), dir: aimDir(caster, point, ry), len: area.length * FT, w: area.width * FT };
    case 'rect':
      return { shape: 'rect', c: copy(point), dir: aimDir(caster, point, ry), len: area.length * FT, w: area.width * FT };
  }
}

/** p relative to o in the frame of a ground direction: u along it, s to its right. */
function local(o: Vec3, dir: [number, number], p: Vec3): [u: number, s: number] {
  const x = p[0] - o[0];
  const z = p[2] - o[2];
  return [x * dir[0] + z * dir[1], -x * dir[1] + z * dir[0]];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Ground distance from (u, s) to the segment from the origin along the unit vector (cu, cs) for `len`. */
function toSegment(u: number, s: number, cu: number, cs: number, len: number): number {
  const k = clamp(u * cu + s * cs, 0, len);
  return Math.hypot(u - cu * k, s - cs * k);
}

/** Whether a figurine with base radius r at p is touched by the shape. A circle is tested in 3D; the others on the ground plane, within 3.05 m (10 ft) of height. */
export function inArea(a: ResolvedArea, p: Vec3, r: number): boolean {
  if (a.shape === 'circle') return Math.hypot(p[0] - a.c[0], p[1] - a.c[1], p[2] - a.c[2]) <= a.r + r;
  const origin = a.shape === 'cone' ? a.apex : a.shape === 'line' ? a.from : a.c;
  if (Math.abs(p[1] - origin[1]) > LEVEL) return false;
  const [u, s] = local(origin, a.dir, p);
  if (a.shape === 'cone') {
    const d = Math.hypot(u, s);
    if (d <= r) return true;
    if (Math.atan2(Math.abs(s), u) <= a.half && d <= a.len + r) return true;
    const cu = Math.cos(a.half);
    const cs = Math.sin(a.half);
    return toSegment(u, s, cu, cs, a.len) <= r || toSegment(u, s, cu, -cs, a.len) <= r;
  }
  const lo = a.shape === 'line' ? 0 : -a.len / 2;
  const du = u - clamp(u, lo, lo + a.len);
  const ds = s - clamp(s, -a.w / 2, a.w / 2);
  return Math.hypot(du, ds) <= r;
}

/**
 * Whether the caster stands in the area of his own cast. He is never among its targets, so the page and the GM are told of him apart.
 * Not for a shape that starts at him (around himself, a cone, a line), nor for a cast that carries him off.
 */
export function inOwnArea(t: TargetSpec, a: ResolvedArea | null, p: Vec3, r: number): boolean {
  if (a === null || t.kind === 'self' || t.relocate === 'caster' || a.shape === 'cone' || a.shape === 'line') return false;
  return inArea(a, p, r);
}

/** 0..1: how far p lies from the shape's origin (centre of a circle; apex, start or near edge otherwise). It orders `targets`. */
export function along(a: ResolvedArea, p: Vec3): number {
  if (a.shape === 'circle') return a.r > 0 ? clamp(Math.hypot(p[0] - a.c[0], p[1] - a.c[1], p[2] - a.c[2]) / a.r, 0, 1) : 0;
  if (!(a.len > 0)) return 0;
  if (a.shape === 'cone') return clamp(Math.hypot(p[0] - a.apex[0], p[2] - a.apex[2]) / a.len, 0, 1);
  const [u] = local(a.shape === 'line' ? a.from : a.c, a.dir, p);
  return clamp((a.shape === 'line' ? u : u + a.len / 2) / a.len, 0, 1);
}

/** The world point at (u, s) in the frame of a ground direction from o, at the height of o. */
function world(o: Vec3, dir: [number, number], u: number, s: number): Vec3 {
  return [o[0] + dir[0] * u - dir[1] * s, o[1], o[2] + dir[1] * u + dir[0] * s];
}

/** Uniform random point inside the shape, at the height of its origin. */
export function pointInArea(a: ResolvedArea, rnd: () => number): Vec3 {
  switch (a.shape) {
    case 'circle': {
      const k = a.r * Math.sqrt(rnd());
      const t = 2 * Math.PI * rnd();
      return [a.c[0] + k * Math.cos(t), a.c[1], a.c[2] + k * Math.sin(t)];
    }
    case 'cone': {
      const k = a.len * Math.sqrt(rnd());
      const t = (2 * rnd() - 1) * a.half;
      return world(a.apex, a.dir, k * Math.cos(t), k * Math.sin(t));
    }
    case 'line':
      return world(a.from, a.dir, rnd() * a.len, (rnd() - 0.5) * a.w);
    case 'rect':
      return world(a.c, a.dir, (rnd() - 0.5) * a.len, (rnd() - 0.5) * a.w);
  }
}

/** Where a relocating caster lands: the point itself, or one base short of a figurine (targetR not null). Never behind the caster. */
export function landing(caster: Vec3, casterR: number, point: Vec3, targetR: number | null): Vec3 {
  if (targetR === null) return copy(point);
  const d = Math.hypot(point[0] - caster[0], point[2] - caster[2]);
  const go = d - casterR - targetR;
  if (!(go > 0)) return copy(caster);
  const k = go / d;
  return [caster[0] + (point[0] - caster[0]) * k, caster[1] + (point[1] - caster[1]) * k, caster[2] + (point[2] - caster[2]) * k];
}

export function distanceFt(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / FT;
}

/**
 * Feet from the caster to the cast's point, what the range is held against: `distanceFt` with each end raised by how
 * high it stands over its floor on a flat map (`lift`, metres: Token.height). The point of a figurine aimed at has its
 * height, the caster's own point (self, direction) and the spot he goes to himself (he keeps his height) the caster's, a
 * point of the ground none. Straight, as a range always
 * is, by the rule of `withRise` the ruler counts height with.
 */
export function reachFt({ kind, relocate }: Pick<TargetSpec, 'kind' | 'relocate'>, caster: { p: Vec3; lift?: number }, point: Vec3, picked: { lift?: number } | null): number {
  const from = caster.lift ?? 0;
  const to = kind === 'token' ? picked?.lift ?? 0 : kind === 'self' || kind === 'direction' || relocate === 'caster' ? from : 0;
  const flat = Math.hypot(point[0] - caster.p[0], point[2] - caster.p[2]);
  return withRise(flat, point[1] + to - (caster.p[1] + from), STRAIGHT) / FT;
}
