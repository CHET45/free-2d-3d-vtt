import type { Place, Resolved } from '../../../shared/fx/types.ts';
import type { Ease, Style } from '../../../shared/fx/vocab.ts';
import { mulberry32 } from '../../../shared/rng.ts';
import { TAU, at, circle, clamp01, direction, emptyFrame, line, sampler } from '../code/math.ts';
import type { Paint2d, Point2d } from '../code/types.ts';
import type { BlockEnv2d, BlockFx2d } from './types.ts';

// Pure curve formulas mirrored from engine/fx/ease.ts: this entry has no 3D dependency.
function ease(name: Ease, u: number): number {
  const x = clamp01(u), c1 = 1.70158, c3 = c1 + 1;
  switch (name) {
    case 'in': return x * x;
    case 'out': return 1 - (1 - x) ** 2;
    case 'inOut': return x * x * (3 - 2 * x);
    case 'inBack': return c3 * x ** 3 - c1 * x * x;
    case 'outBack': return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
    case 'outElastic': return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((10 * x - 0.75) * TAU / 3) + 1;
    case 'inExpo': return x === 0 ? 0 : 2 ** (10 * x - 10);
    case 'outExpo': return x === 1 ? 1 : 1 - 2 ** (-10 * x);
    case 'snap': return x <= 0.8 ? 0 : 1 - (1 - (x - 0.8) / 0.2) ** 3;
    default: return x;
  }
}

const lerp = (a: Point2d, b: Point2d, u: number): Point2d => ({ x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u });
const sep = (a: Point2d, b: Point2d): number => Math.hypot(a.x - b.x, a.z - b.z);
const copy = (p: Point2d | null): Point2d | null => p && { ...p };
const fade = (t: number, life: number, out: number): number => out > 0 ? clamp01((life - t) / out) : 1;
function disc(rand: () => number, radius: number): Point2d {
  const angle = rand() * TAU, r = radius * Math.sqrt(rand());
  return { x: Math.cos(angle) * r, z: Math.sin(angle) * r };
}

/** Material approximations use Canvas blending and a secondary-colour core. */
function ink(p: { style: Style; glow: number }, scale: number): Pick<Paint2d, 'blend' | 'glow'> {
  const opaque = p.style === 'ink' || p.style === 'solid' || p.style === 'smoke';
  return { blend: opaque ? 'source-over' : 'lighter', glow: opaque ? 0 : p.glow * scale };
}
function halo(point: Point2d, radius: number, color: string, alpha: number, tag: string): Paint2d {
  return { kind: 'ellipse', at: { ...point }, rx: radius, rz: radius, rotation: 0, color, alpha, blend: 'lighter', glow: radius * 0.5, tag };
}

/** Clip a sampled centreline backwards by physical metres, interpolating its tail. */
function tail(points: Point2d[], length: number): Point2d[] {
  if (length <= 0 || points.length < 2) return [];
  const result = [points[points.length - 1]];
  let left = length;
  for (let i = points.length - 2; i >= 0; i--) {
    const end = points[i + 1], start = points[i], distance = sep(start, end);
    if (distance > left) { result.push(lerp(end, start, left / distance)); break; }
    if (distance > 1e-10) result.push(start);
    left -= distance;
  }
  return result.reverse();
}

export function projectile(env: BlockEnv2d, p: Resolved<'projectile'>): BlockFx2d {
  const start = copy(env.place(p.from));
  const facing = env.figure?.(p.from)?.facing ?? 0;
  const rand = mulberry32(env.seed);
  const scatter = disc(rand, p.scatter);
  const sparks = Array.from({ length: p.sparks }, () => ({ emit: rand() * p.dur, angle: rand() * TAU, speed: 0.5 + rand() * 1.5 }));
  const side = ((env.repeatIndex ?? 0) + Math.max(0, env.targetIndex ?? 0)) % 2 === 1 ? -1 : 1;
  return sampler(env, (t) => {
    const frame = emptyFrame(), live = env.place(p.to);
    if (!start || !live) return frame;
    const end = at(live, scatter.x, scatter.z);
    const dir = direction(start, end, facing), across = { x: -dir.z, z: dir.x };
    const u = p.dur > 0 ? clamp01(t / p.dur) : 1;
    const alpha = p.fade > 0 ? 1 - clamp01((t - p.dur) / p.fade) : t <= p.dur ? 1 : 0;
    const point = (v: number): Point2d => {
      // Exact anchors at either endpoint, including back/elastic easing and floating-point sin(pi).
      if (v <= 0) return { ...start };
      if (v >= 1) return { ...end };
      const base = lerp(start, end, ease(p.ease, v));
      const bow = side * p.curve * Math.sin(Math.PI * v);
      return at(base, across.x * bow, across.z * bow);
    };
    const head = point(u);
    const samples = Array.from({ length: 49 }, (_, i) => point(u * i / 48));
    if (p.trail > 0 && u > 0 && alpha > 0) {
      const points = tail(samples, p.trail * alpha);
      if (points.length > 1) frame.over.push({ ...line(points, p.size * 0.5, p.color, alpha * 0.65, 'projectile-trail'), ...ink(p, p.size) });
    }
    // Lob height has no map displacement: its sign swells/shrinks the head diameter instead.
    const swell = env.reducedMotion ? 1 : Math.max(0.25, 1 + p.arc * 4 * u * (1 - u) / Math.max(1, p.size));
    const size = p.size * swell;
    const tangent = direction(point(Math.max(0, u - 0.01)), point(Math.min(1, u + 0.01)), facing);
    const normal = { x: -tangent.z, z: tangent.x };
    const roll = env.reducedMotion ? 0 : p.spin * t;
    if (p.shape !== 'none' && alpha > 0) {
      if (p.shape === 'orb') {
        frame.over.push({ kind: 'ellipse', at: head, rx: size / 2, rz: size / 2, rotation: 0,
          color: p.color, alpha, tag: 'projectile-head', ...ink(p, size) });
        frame.over.push({ kind: 'ellipse', at: at(head, -size * 0.12, -size * 0.12), rx: size * 0.19, rz: size * 0.19, rotation: 0,
          color: p.color2, alpha: alpha * 0.75, tag: 'projectile-core', ...ink(p, size * 0.2) });
      } else if (p.shape === 'bolt') {
        let points = tail(samples, size * 2.5);
        if (points.length < 2) points = [at(head, -tangent.x * size, -tangent.z * size), head];
        frame.over.push({ ...line(points, size * 0.45, p.color, alpha, 'projectile-head'), ...ink(p, size) });
      } else if (p.shape === 'shard') {
        const width = size * (0.12 + 0.13 * Math.abs(Math.cos(roll)));
        const back = at(head, -tangent.x * size * 1.5, -tangent.z * size * 1.5);
        frame.over.push({ kind: 'path', points: [head, at(back, normal.x * width, normal.z * width), at(back, -normal.x * width, -normal.z * width)],
          width: 0, color: p.color, alpha, tag: 'projectile-head', fill: true, closed: true, ...ink(p, size) });
      } else {
        const wing = { x: normal.x * Math.cos(roll) + tangent.x * Math.sin(roll), z: normal.z * Math.cos(roll) + tangent.z * Math.sin(roll) };
        const points = Array.from({ length: 21 }, (_, i) => {
          const v = i / 20, across = (v - 0.5) * size, bow = 2 * v * (1 - v) * size;
          return at(head, wing.x * across + tangent.x * bow, wing.z * across + tangent.z * bow);
        });
        frame.over.push({ ...line(points, size * 0.25, p.color, alpha, 'projectile-head'), ...ink(p, size) });
      }
      if (p.glow > 0 && env.quality !== 'low') frame.over.push(halo(head, size * 1.2 * p.glow, p.color, alpha * 0.12, 'projectile-halo'));
    }
    sparks.forEach((spark, i) => {
      const age = t - spark.emit;
      if (age < 0 || age >= 0.35 || (env.quality === 'low' && i % 2)) return;
      const origin = point(p.dur > 0 ? spark.emit / p.dur : 1);
      const travel = env.reducedMotion ? 0.03 : age * spark.speed;
      const from = at(origin, Math.cos(spark.angle) * travel, Math.sin(spark.angle) * travel);
      const to = at(from, Math.cos(spark.angle) * Math.max(0.03, p.size * 0.15), Math.sin(spark.angle) * Math.max(0.03, p.size * 0.15));
      frame.over.push({ ...line([from, to], Math.max(0.015, p.size * 0.08), i % 2 ? p.color2 : p.color, (1 - age / 0.35) * alpha, 'projectile-spark'), ...ink(p, p.size * 0.3) });
    });
    if (p.light && env.quality !== 'low') frame.under.push(halo(head, Math.max(0.5, size * 2), p.color, alpha * 0.12, 'projectile-light'));
    return frame;
  });
}

export function beam(env: BlockEnv2d, p: Resolved<'beam'>): BlockFx2d {
  const rand = mulberry32(env.seed);
  // Random coefficients are created once; changing the integer time step gives a seekable zigzag.
  const bends = Array.from({ length: 11 }, () => ({ phase: rand() * TAU, frequency: 1 + rand() * 20 }));
  return sampler(env, (t) => {
    const frame = emptyFrame(), start = env.place(p.from), end = env.place(p.to);
    if (!start || !end) return frame;
    const reach = p.extend > 0 ? clamp01(t / p.extend) : 1;
    const front = lerp(start, end, reach), dir = direction(start, end, env.figure?.(p.from)?.facing);
    const alpha = fade(t, env.life, p.out);
    const pulse = p.pulse > 0 && !env.reducedMotion ? 1 + 0.25 * Math.sin(TAU * p.pulse * t) : 1;
    const step = Math.floor(t * 18);
    const points = Array.from({ length: 13 }, (_, i) => {
      const v = i / 12, base = lerp(start, front, v);
      if (i === 0 || i === 12 || env.reducedMotion) return base;
      const bend = bends[i - 1];
      const offset = Math.sin(step * bend.frequency + bend.phase) * p.jitter * p.width * 2.5 * Math.sin(v * Math.PI) * reach;
      return at(base, -dir.z * offset, dir.x * offset);
    });
    frame.over.push({ ...line(points, p.width * pulse, p.color, alpha, 'beam'), ...ink(p, p.width) });
    frame.over.push({ ...line(points.map((point) => ({ ...point })), p.width * pulse * 0.3, p.color2, alpha * 0.7, 'beam-core'), ...ink(p, p.width * 0.25) });
    if (p.ends === 'flare') {
      for (const point of [start, front]) frame.over.push(halo(point, p.width * 1.25 * Math.max(0.3, p.glow), p.color, alpha * 0.45, 'beam-flare'));
    } else if (p.ends === 'ring' && reach >= 1) {
      frame.over.push({ ...circle(end, p.width * 1.35, p.width * 0.5, p.color, alpha * 0.6), tag: 'beam-ring', ...ink(p, p.width) });
    }
    if (p.light && env.quality !== 'low') frame.under.push(halo(front, Math.max(0.5, p.width * 3), p.color, alpha * 0.15, 'beam-light'));
    return frame;
  });
}

export function slash(env: BlockEnv2d, p: Resolved<'slash'>): BlockFx2d {
  const centre = copy(env.place(p.on));
  const rand = mulberry32(env.seed), spread = disc(rand, p.spread);
  const roll = p.angle + (rand() * 2 - 1) * p.randomAngle;
  const casterPlace: Place = { base: 'caster', part: 'feet', offset: [0, 0, 0] };
  const caster = env.place(casterPlace);
  const point = env.place({ base: 'point', part: 'feet', offset: [0, 0, 0] });
  const facing = env.figure?.(casterPlace)?.facing ?? env.figure?.(p.on)?.facing ?? 0;
  const unit = (v: Point2d | null | undefined): Point2d | null => {
    if (!v) return null;
    const length = Math.hypot(v.x, v.z);
    return length > 0 && Number.isFinite(length) ? { x: v.x / length, z: v.z / length } : null;
  };
  const areaDir = env.area && env.area.shape !== 'circle' ? env.area.dir : null;
  // The cut centre is independent of the cast aim. Capture the host's aim before any geometric fallback.
  const forward = unit(env.forward) ?? unit(areaDir && { x: areaDir[0], z: areaDir[1] })
    ?? unit(caster && point && { x: point.x - caster.x, z: point.z - caster.z })
    ?? { x: Math.sin(facing), z: Math.cos(facing) };
  const right = { x: -forward.z, z: forward.x };
  // Camera means the map plane. Aim compresses the vertical axis into 12% of the aim direction.
  const across = p.facing === 'camera' ? { x: 1, z: 0 } : right;
  const upward = p.facing === 'camera' ? { x: 0, z: -1 } : { x: forward.x * (p.facing === 'aim' ? 0.12 : 1), z: forward.z * (p.facing === 'aim' ? 0.12 : 1) };
  const along = { x: across.x * Math.cos(roll) + upward.x * Math.sin(roll), z: across.z * Math.cos(roll) + upward.z * Math.sin(roll) };
  const bulge = { x: -across.x * Math.sin(roll) + upward.x * Math.cos(roll), z: -across.z * Math.sin(roll) + upward.z * Math.cos(roll) };
  return sampler(env, (t) => {
    const frame = emptyFrame();
    if (!centre) return frame;
    const on = at(centre, spread.x, spread.z);
    const drawn = env.reducedMotion ? 1 : env.life > 0 && Number.isFinite(env.life) ? clamp01(t / (env.life * 0.4)) : 1;
    if (!(drawn > 0)) return frame;
    const alpha = fade(t, env.life, p.out);
    const points = Array.from({ length: 25 }, (_, i) => {
      const u = drawn * i / 24, length = (u - 0.5) * p.length, curve = u * (1 - u) * p.curve * p.length;
      return at(on, along.x * length + bulge.x * curve, along.z * length + bulge.z * curve);
    });
    const layer = p.facing === 'ground' ? frame.under : frame.over;
    layer.push({ ...line(points, p.width, p.color, alpha, 'slash'), ...ink(p, p.width) });
    layer.push({ ...line(points.map((point) => ({ ...point })), p.width * 0.25, p.color2, alpha * 0.7, 'slash-core'), ...ink(p, p.width * 0.25) });
    if (p.glow > 0 && env.quality !== 'low') layer.push(halo(on, p.length * 0.25 * p.glow, p.color, alpha * drawn * 0.08, 'slash-halo'));
    return frame;
  });
}
