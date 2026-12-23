// Zones: the footprint of a lasting effect, and the zone a committed cast leaves. No three, no DOM, no Node.

import { isHexColor } from '../figure.ts';
import { inArea, resolveArea } from '../fx/geometry.ts';
import type { ResolvedArea } from '../fx/geometry.ts';
import { LIMITS } from '../limits.ts';
import type { Ability, Id, SceneObject, Traits, Vec2, Vec3, ZoneArea, ZoneLeave } from '../model.ts';
import type { CastEvent } from '../protocol.ts';
import { FT } from '../units.ts';

const CIRCLE_SEGMENTS = 32;
/** Figurines more than 10 ft above or below a flat shape are on another level, as inArea has it. */
const LEVEL = 3.05;
/** What ZoneLeave falls back to, feet and seconds. */
const DEFAULT_HEIGHT_FT = 3;
const DEFAULT_RADIUS_FT = 5;
const MAX_AFTER = 3;
/** The half angle of a cone as the reader of a zone body takes it. */
const CONE_HALF: readonly [number, number] = [0.08, 1.571];
const FALLBACK_COLOR = '#ffffff';

/** The outline of a zone area as a polygon in the object's frame; a circle becomes 32 points. */
export function areaOutline(a: ZoneArea, segments: number = CIRCLE_SEGMENTS): Vec2[] {
  switch (a.shape) {
    case 'circle':
      return Array.from({ length: segments }, (_, i) => {
        const t = (2 * Math.PI * i) / segments;
        return [a.r * Math.cos(t), a.r * Math.sin(t)];
      });
    case 'rect':
      return [[-a.w / 2, -a.len / 2], [a.w / 2, -a.len / 2], [a.w / 2, a.len / 2], [-a.w / 2, a.len / 2]];
    case 'cone': {
      // The arc gets as many points as a full circle of `segments` would give it, and never fewer than two edges.
      const n = Math.max(2, Math.ceil((segments * a.half) / Math.PI));
      const arc = Array.from({ length: n + 1 }, (_, i): Vec2 => {
        const t = -a.half + (2 * a.half * i) / n;
        return [a.len * Math.sin(t), a.len * Math.cos(t)];
      });
      return [[0, 0], ...arc];
    }
    case 'line':
      return [[-a.w / 2, 0], [a.w / 2, 0], [a.w / 2, a.len], [-a.w / 2, a.len]];
    case 'poly':
      return a.pts.map((p) => [p[0], p[1]]);
  }
}

/** The facing whose forward, (sin ry, cos ry), is this ground direction. */
const facing = (dir: [number, number]): number => Math.atan2(dir[0], dir[1]);
const copy = (v: Vec3): Vec3 => [v[0], v[1], v[2]];

/**
 * One converter per shape of ResolvedArea, keyed by the shape: a shape that stage C adds, renames or drops, or a member
 * read here that it renames, fails tsc on this table.
 */
const FROM_CAST: { [K in ResolvedArea['shape']]: (r: Extract<ResolvedArea, { shape: K }>) => { p: Vec3; ry: number; area: ZoneArea } } = {
  circle: (r) => ({ p: copy(r.c), ry: 0, area: { shape: 'circle', r: r.r } }),
  cone: (r) => ({ p: copy(r.apex), ry: facing(r.dir), area: { shape: 'cone', len: r.len, half: r.half } }),
  line: (r) => ({ p: copy(r.from), ry: facing(r.dir), area: { shape: 'line', len: r.len, w: r.w } }),
  rect: (r) => ({ p: copy(r.c), ry: facing(r.dir), area: { shape: 'rect', len: r.len, w: r.w } }),
};

/** The aimed shape of a cast as a place and an area: a circle and a rectangle keep their centre, a cone its apex, a line its start. */
export function areaFromCast(r: ResolvedArea): { p: Vec3; ry: number; area: ZoneArea } {
  return (FROM_CAST[r.shape] as (r: ResolvedArea) => { p: Vec3; ry: number; area: ZoneArea })(r);
}

/** Signed distance from a ground point to a polygon's outline, negative inside. */
function polyGap(pts: readonly Vec2[], x: number, z: number): number {
  let d = Infinity;
  let inner = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inner = !inner;
    const dx = xi - xj;
    const dz = zi - zj;
    const len2 = dx * dx + dz * dz;
    const k = len2 > 0 ? Math.min(1, Math.max(0, ((x - xj) * dx + (z - zj) * dz) / len2)) : 0;
    d = Math.min(d, Math.hypot(x - xj - k * dx, z - zj - k * dz));
  }
  return inner ? -d : d;
}

/** Whether a ground point at height y, with a radius, lies in the zone's footprint and within its level (3.05 m, as inArea). */
export function inZone(area: ZoneArea, p: Vec3, ry: number, s: number, point: Vec3, r: number): boolean {
  const dir: [number, number] = [Math.sin(ry), Math.cos(ry)];
  switch (area.shape) {
    case 'circle':
      return inArea({ shape: 'circle', c: p, r: s * area.r }, point, r);
    case 'cone':
      return inArea({ shape: 'cone', apex: p, dir, len: s * area.len, half: area.half }, point, r);
    case 'line':
      return inArea({ shape: 'line', from: p, dir, len: s * area.len, w: s * area.w }, point, r);
    case 'rect':
      return inArea({ shape: 'rect', c: p, dir, len: s * area.len, w: s * area.w }, point, r);
    case 'poly': {
      if (Math.abs(point[1] - p[1]) > LEVEL) return false;
      const dx = point[0] - p[0];
      const dz = point[2] - p[2];
      const x = (dx * dir[1] - dz * dir[0]) / s;
      const z = (dx * dir[0] + dz * dir[1]) / s;
      return s * polyGap(area.pts, x, z) <= r;
    }
  }
}

const millimetres = (n: number) => Math.round(n * 1000) / 1000 + 0;
const clamp = (n: number, range: readonly [number, number]) => Math.min(range[1], Math.max(range[0], n));
/** A size of a zone body: inside LIMITS.zoneSize, rounded as the reader rounds it. */
const zoneSize = (n: number) => clamp(millimetres(n), LIMITS.zoneSize);

const TURN = 2 * Math.PI;
/** The largest angle on the millimetre grid inside (−π, π], as the reader of an angle keeps it. */
const EDGE = Math.floor(Math.PI * 1000) / 1000;
function storedAngle(a: number): number {
  let r = a % TURN;
  if (r > Math.PI) r -= TURN;
  else if (r <= -Math.PI) r += TURN;
  return Math.min(EDGE, Math.max(-EDGE, Math.round(r * 1000) / 1000)) + 0;
}

/** Every length, width and radius shortened to the upper bound of LIMITS.zoneSize; the origin and the facing stay. */
function bounded(a: ZoneArea): ZoneArea {
  switch (a.shape) {
    case 'circle':
      return { shape: 'circle', r: zoneSize(a.r) };
    case 'rect':
      return { shape: 'rect', len: zoneSize(a.len), w: zoneSize(a.w) };
    case 'cone':
      return { shape: 'cone', len: zoneSize(a.len), half: clamp(millimetres(a.half), CONE_HALF) };
    case 'line':
      return { shape: 'line', len: zoneSize(a.len), w: zoneSize(a.w) };
    case 'poly':
      return { shape: 'poly', pts: a.pts.map(([x, z]) => [millimetres(x), millimetres(z)]) };
  }
}

/** At most LIMITS.objName characters, never a half of a surrogate pair. */
function objName(name: string): string {
  let out = '';
  for (const ch of name.replace(/\s+/gu, ' ').trim()) {
    if (out.length + ch.length > LIMITS.objName) break;
    out += ch;
  }
  return out.trim();
}

/**
 * The zone a committed cast leaves: 5.3 and 5.4, every size brought inside the limits of a zone body, so that what it
 * answers always passes `objectBody`. `char`: the character of the caster's figurine. null when the ability leaves nothing.
 */
export function zoneFromCast(
  leaves: ZoneLeave, ability: Pick<Ability, 'id' | 'name' | 'icon' | 'target'>, ev: CastEvent, o: { hidden: boolean; id: Id; char: Id | null; to?: readonly string[] },
): SceneObject | null {
  if (leaves === null || leaves === undefined) return null;
  const aimed = resolveArea(ability.target, ev.caster.p, ev.point, ev.face ?? ev.caster.ry);
  const foot = aimed === null
    ? { p: copy(ev.point), ry: 0, area: { shape: 'circle', r: (leaves.radius ?? DEFAULT_RADIUS_FT) * FT } satisfies ZoneArea }
    : areaFromCast(aimed);
  const color = [leaves.color, ability.icon.color].find(isHexColor) ?? FALLBACK_COLOR;
  const after = leaves.after ?? Math.min(ev.dur / 2, MAX_AFTER);
  const rounds = leaves.rounds === null || leaves.rounds === undefined ? null : clamp(Math.round(leaves.rounds), LIMITS.zoneRounds);
  const { body, pattern, fill, edge, motion } = leaves.look;
  const hp = leaves.hp ?? 0;
  const traits: Traits = {};
  if (hp > 0) traits.hp = { cur: hp, max: hp, tough: 0, at0: 'break' };
  if (rounds !== null) traits.lasting = { left: rounds, of: rounds };
  traits.origin = { by: ev.by, ability: ability.id, cast: { id: ev.id, token: ev.caster.token, char: o.char } };
  // a cast that touched the fog drawn by hand: the players it did not reach get the zone under a plain name (viewObject)
  if (o.to !== undefined) traits.origin.to = [...o.to];
  // the caster's to dismiss
  if (o.char !== null) traits.control = { who: [o.char], may: ['dismiss'] };
  return {
    id: o.id,
    body: {
      kind: 'zone',
      area: bounded(foot.area),
      h: clamp(millimetres((leaves.height ?? DEFAULT_HEIGHT_FT) * FT), LIMITS.zoneHeight),
      look: { body, pattern, fill, edge, motion },
      color: color.toLowerCase(),
    },
    tpl: null,
    base: null,
    name: objName(leaves.name ?? '') || objName(ability.name),
    note: leaves.note ?? '',
    gmNotes: '',
    p: [millimetres(foot.p[0]), millimetres(foot.p[1]), millimetres(foot.p[2])],
    ry: storedAngle(foot.ry),
    s: 1,
    hidden: o.hidden || ev.gm?.audience === 'gm',
    gone: false,
    solid: leaves.solid ?? false,
    walk: false,
    since: Math.round(ev.at + 1000 * after),
    wreck: null,
    traits,
  };
}
