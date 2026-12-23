import { pointInArea } from '../../../shared/fx/geometry.ts';
import { hash32, mulberry32 } from '../../../shared/rng.ts';
import type { Resolved } from '../../../shared/fx/types.ts';
import type { Ease, Style } from '../../../shared/fx/vocab.ts';
import { TAU, at, circle, clamp01, emptyFrame, envelope, polar, sampler, smooth } from '../code/math.ts';
import type { Paint2d, Point2d } from '../code/types.ts';
import type { BlockEnv2d, BlockFx2d } from './types.ts';

export const blend = (style: Style): 'source-over' | 'lighter' =>
  style === 'ink' || style === 'smoke' || style === 'solid' ? 'source-over' : 'lighter';

/** Use the same retained prefix at both qualities; never seed a smaller, different cloud. */
export function visibleCount(count: number, env: BlockEnv2d): number {
  return env.quality === 'low' ? Math.min(count, Math.max(4, Math.round(count * 0.4))) : count;
}

export function disc(on: Point2d, radius: number, color: string, alpha: number, tag: string): Extract<Paint2d, { kind: 'ellipse' }> {
  return { kind: 'ellipse', at: { ...on }, rx: Math.max(0, radius), rz: Math.max(0, radius), rotation: 0, color, alpha, tag };
}

/** One radial-gradient wash stays inside the advertised reach and needs no Canvas shadow blur. */
export function softLight(on: Point2d, radius: number, color: string, power: number, tag: string): Paint2d[] {
  if (!(power > 0) || !(radius > 0)) return [];
  const strength = 1 - Math.exp(-Math.max(0, power) / 3);
  return [{ ...disc(on, radius, color, strength * 0.5, tag), soft: true, blend: 'lighter' }];
}

/** Local copy of the shared easing vocabulary: the 2D bundle must not import engine/. */
export function eased(name: Ease, t: number): number {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  switch (name) {
    case 'in': return x * x;
    case 'out': return 1 - (1 - x) ** 2;
    case 'inOut': return smooth(x);
    case 'inBack': return c3 * x ** 3 - c1 * x * x;
    case 'outBack': return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
    case 'outElastic': return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((10 * x - 0.75) * TAU / 3) + 1;
    case 'inExpo': return x === 0 ? 0 : 2 ** (10 * x - 10);
    case 'outExpo': return x === 1 ? 1 : 1 - 2 ** (-10 * x);
    case 'snap': return x <= 0.8 ? 0 : 1 - (1 - (x - 0.8) / 0.2) ** 3;
    default: return x;
  }
}

interface Seed {
  phase: number;
  angle: number;
  radial: number;
  variance: number;
}

function seeds(count: number, rand: () => number): Seed[] {
  return Array.from({ length: Math.max(0, Math.round(count)) }, () => ({
    phase: rand(), angle: rand() * TAU, radial: Math.sqrt(rand()), variance: rand(),
  }));
}

/** XZ projection of a burst: vertical columns are a bright footprint, never a displaced map point. */
export function burst(env: BlockEnv2d, p: Resolved<'burst'>): BlockFx2d {
  const rand = mulberry32(env.seed);
  const anchor = env.place(p.on);
  const spreadAngle = rand() * TAU;
  const spread = p.spread * Math.sqrt(rand());
  // Copy even when spread is zero: a host can reuse/mutate its point object later.
  const on = anchor && polar(anchor, spread, spreadAngle);
  const starAngle = rand() * Math.PI;
  const sparks = seeds(p.sparks, rand);
  return sampler(env, (t) => {
    const frame = emptyFrame();
    if (!on) return frame;
    if (p.scorch > 0 && t < p.scorch) {
      frame.under.push(disc(on, p.radius * 0.8, '#14100e', 0.85 * (1 - t / p.scorch), 'scorch'));
    }
    if (!(t < p.dur)) return frame;
    const k = clamp01(t / Math.max(p.dur, 1e-8));
    const grown = env.reducedMotion ? 0.8 : Math.max(0, eased(p.ease, k));
    const size = Math.max(0, p.radius * (p.implode ? 1 - grown : grown));
    const alpha = p.implode ? Math.sqrt(k) * (1 - k ** 8) : (1 - k) ** 1.5;
    const ink = { color: p.color, alpha, blend: blend(p.style), glow: p.glow * p.radius * 0.12 };
    if (p.shape === 'ring' || p.shape === 'shock') {
      frame.over.push({ ...circle(on, size, Math.max(0.01, size * (p.shape === 'ring' ? 0.2 : 0.035)), p.color, alpha),
        ...ink, tag: p.shape === 'ring' ? 'burst-ring' : 'burst-shock' });
      if (p.shape === 'shock') frame.over.push({ ...disc(on, size, p.color2, alpha * 0.04, 'burst-core'), blend: ink.blend });
    } else if (p.shape === 'star') {
      frame.over.push({ kind: 'path', points: Array.from({ length: 16 }, (_, i) => polar(on,
        size * (i % 2 ? 0.25 : 1), starAngle + i * TAU / 16)), closed: true, fill: true, width: 0,
        ...ink, tag: 'burst-star' });
    } else {
      // Height changes intensity by a bounded amount; there is no camera-space height in a top-down map.
      const heightCue = p.shape === 'column' ? 0.6 + 0.4 * (1 - Math.exp(-p.height / Math.max(p.radius, 0.01))) : 0.85;
      frame.over.push({ ...disc(on, size, p.color, alpha * heightCue, p.shape === 'column' ? 'burst-column' : 'burst-body'),
        blend: ink.blend, glow: ink.glow });
      frame.over.push({ ...circle(on, size, Math.max(0.015, size * 0.06), p.color2, alpha * 0.7),
        blend: ink.blend, tag: 'burst-rim' });
      frame.over.push({ ...disc(on, size * 0.4, p.color2, alpha * 0.45, 'burst-core'), blend: ink.blend });
    }
    if (p.glow > 0 && env.quality !== 'low') {
      frame.over.push(...softLight(on, Math.max(size, p.radius * 0.3) * 1.3, p.color, alpha * p.glow * 1.8, 'burst-halo'));
    }
    if (p.light) frame.under.push(...softLight(on, p.radius * 3, p.color, 4 * (1 - k) ** 2, 'burst-light'));
    sparks.slice(0, visibleCount(sparks.length, env)).forEach((s) => {
      const age = env.reducedMotion ? 0.3 : k;
      const travel = p.implode ? p.radius * (1 - age * age) : p.radius * 1.6 * age * (1 - age * 0.5);
      const head = polar(on, travel * (0.6 + s.variance * 0.4), s.angle);
      const tail = polar(on, Math.max(0, travel * (0.6 + s.variance * 0.4) - p.radius * 0.1), s.angle);
      frame.over.push({ kind: 'path', points: [tail, head], width: Math.max(0.025, p.radius * 0.025),
        color: s.phase < 0.5 ? p.color : p.color2, alpha: alpha * smooth(k / 0.08), glow: ink.glow,
        blend: ink.blend, tag: 'burst-spark' });
    });
    return frame;
  });
}

/** A token footprint and rising sparkle cues that follow only a currently resolvable figure. */
export function aura(env: BlockEnv2d, p: Resolved<'aura'>): BlockFx2d {
  const motes = seeds(p.motes, mulberry32(env.seed));
  const feet = { ...p.on, part: 'feet' as const };
  return sampler(env, (t) => {
    const frame = emptyFrame();
    const who = env.figure?.(p.on);
    if (!who) return frame;
    const on = env.place(feet);
    if (!on) return frame;
    const radius = Math.max(0.01, who.radius) * p.size;
    const fade = envelope(t, env.life, p.in, p.out);
    const pulse = !env.reducedMotion && p.pulse > 0 ? 1 - 0.3 * (0.5 - 0.5 * Math.cos(TAU * p.pulse * t)) : 1;
    const alpha = fade * pulse;
    const ink = { blend: blend(p.style), glow: radius * p.glow * 0.25 };
    if (p.ring) frame.under.push({ ...circle(on, radius * 1.6, radius * 0.2, p.color, alpha * 0.7), ...ink, tag: 'aura-ring' });
    if (p.shell) {
      frame.over.push({ ...disc(on, radius * 1.35, p.color2, alpha * 0.24, 'aura-shell'), ...ink });
      frame.over.push({ ...circle(on, radius * 1.35, radius * 0.1, p.color, alpha * 0.7), ...ink, tag: 'aura-rim' });
    }
    if (p.glow > 0 && env.quality !== 'low' && (p.shell || p.ring || p.motes > 0)) {
      frame.under.push(...softLight(on, radius * 2.4, p.color, alpha * p.glow * 0.8, 'aura-halo'));
    }
    motes.slice(0, visibleCount(motes.length, env)).forEach((s) => {
      const phase = env.reducedMotion ? s.phase : (t / 0.9 + s.phase) % 1;
      // Height is a size/brightness cue, without changing map XZ or the token's pose.
      const size = 0.035 * p.size * (0.65 + phase * 0.6);
      const opacity = env.reducedMotion ? 0.8 : smooth(phase / 0.1) * (1 - smooth((phase - 0.65) / 0.35));
      frame.over.push({ ...disc(polar(on, radius * 1.2 * s.radial, s.angle), size, s.variance < 0.5 ? p.color : p.color2,
        fade * opacity, 'aura-mote'), ...ink });
    });
    return frame;
  });
}

interface Particle extends Seed {
  born: number;
  /** Shared resolved aim spot, fixed in world coordinates, not relative to the moving anchor. */
  spot: Point2d | null;
}

function particlePosition(mode: Resolved<'particles'>['mode'], s: Particle, on: Point2d, to: Point2d | null,
  age: number, life: number, radius: number, speed: number): Point2d {
  const u = age / life;
  switch (mode) {
    case 'burst': return polar(on, speed * age * (1 - u * 0.5), s.angle);
    case 'gather': return polar(on, radius * (1 - u * u), s.angle);
    case 'rise':
    case 'fall': return s.spot ? { ...s.spot } : polar(on, radius * s.radial, s.angle);
    case 'orbit': return polar(on, radius * (0.6 + s.variance * 0.4), s.angle + speed * age / Math.max(radius, 0.01));
    case 'stream': {
      const start = s.spot ?? polar(on, radius * 0.15, s.angle);
      const end = to ?? on;
      const wave = radius * 0.15 * Math.sin(Math.PI * u);
      return at({ x: start.x + (end.x - start.x) * u, z: start.z + (end.z - start.z) * u },
        Math.cos(s.angle) * wave, Math.sin(s.angle) * wave);
    }
  }
}

function particlePaint(sprite: Resolved<'particles'>['sprite'], on: Point2d, next: Point2d, size: number,
  stretch: number, color: string, alpha: number, glow: number, angle: number): Paint2d {
  const dx = next.x - on.x;
  const dz = next.z - on.z;
  const distance = Math.hypot(dx, dz);
  const rotation = distance > 1e-8 ? Math.atan2(dz, dx) : angle;
  const rx = size * (1 + stretch * Math.min(12, distance * 4 / Math.max(size, 0.0001)));
  const ink = { color, alpha, glow: sprite === 'smoke' ? 0 : glow,
    blend: sprite === 'smoke' ? 'source-over' as const : 'lighter' as const, tag: 'particle' };
  if (sprite === 'shard' || sprite === 'flake') {
    const local = (x: number, z: number) => at(on, Math.cos(rotation) * x - Math.sin(rotation) * z,
      Math.sin(rotation) * x + Math.cos(rotation) * z);
    const points = sprite === 'shard' ? [local(rx, 0), local(-rx * 0.5, size * 0.6), local(-rx * 0.5, -size * 0.6)]
      : Array.from({ length: 12 }, (_, i) => local(Math.cos(i * TAU / 12) * rx * (i % 2 ? 0.32 : 1),
        Math.sin(i * TAU / 12) * size * (i % 2 ? 0.32 : 1)));
    return { kind: 'path', points, fill: true, closed: true, width: 0, ...ink };
  }
  return { kind: 'ellipse', at: { ...on }, rx: sprite === 'spark' ? rx * 1.8 : rx,
    rz: sprite === 'spark' ? size * 0.28 : size, rotation, ...ink };
}

/** Closed-form particles: births and scatter are seeded once; samples never advance simulation state. */
export function particles(env: BlockEnv2d, p: Resolved<'particles'>): BlockFx2d {
  const rand = mulberry32(env.seed);
  const life = Math.max(1e-8, Math.min(p.life, p.dur));
  const cloud: Particle[] = seeds(p.count, rand).map((s) => {
    // Same semantics as the 3D shader: area applies to rise/fall spots and stream starts.
    const area = p.inArea && env.area && (p.mode === 'rise' || p.mode === 'fall' || p.mode === 'stream')
      ? pointInArea(env.area, rand) : null;
    return { ...s, born: p.mode === 'burst' ? 0 : s.phase * Math.max(p.dur - life, 0),
      spot: area ? { x: area[0], z: area[2] } : null };
  });
  return sampler(env, (t) => {
    const frame = emptyFrame();
    if (!(t < p.dur)) return frame;
    const on = env.place(p.on);
    const to = p.mode === 'stream' ? env.place(p.to) : null;
    if (!on || (p.mode === 'stream' && !to)) return frame;
    cloud.slice(0, visibleCount(cloud.length, env)).forEach((s) => {
      const age = t - s.born;
      if (age < 0 || !(age < life)) return;
      const u = age / life;
      const moveAge = env.reducedMotion ? life * 0.4 : age;
      const onParticle = particlePosition(p.mode, s, on, to, moveAge, life, p.radius, p.speed);
      const next = particlePosition(p.mode, s, on, to, Math.min(moveAge + 0.03, life), life, p.radius, p.speed);
      // Vertical rise, fall and gravity have no map translation. Encode their height boundedly in sprite size.
      const height = p.mode === 'rise' ? p.speed * moveAge - p.gravity * moveAge * moveAge * 0.5
        : p.mode === 'fall' ? p.radius - p.speed * moveAge - p.gravity * moveAge * moveAge * 0.5
        : p.mode === 'burst' ? -p.gravity * moveAge * moveAge * 0.5 : 0;
      const heightCue = 1 + 0.2 * Math.tanh(height / Math.max(p.radius, 0.01));
      const size = p.size * 0.5 * Math.sqrt(Math.max(0, 1 - u)) * heightCue;
      const alpha = smooth(u / 0.1) * (1 - smooth((u - 0.6) / 0.4)) * (0.35 + 0.65 * Math.min(1, p.glow));
      frame.over.push(particlePaint(p.sprite, onParticle, next, size, env.reducedMotion ? 0 : p.stretch,
        s.variance < 0.5 ? p.color : p.color2, alpha, p.size * p.glow, s.angle));
    });
    return frame;
  });
}

/** Smooth deterministic noise; no PRNG state is consumed during a sample or a seek. */
function flickerAt(seed: number, t: number): number {
  const x = t * 20;
  const i = Math.floor(x);
  const a = mulberry32(hash32(seed, i))();
  const b = mulberry32(hash32(seed, i + 1))();
  return a + (b - a) * smooth(x - i);
}

/** An additive radial cue on the map, rather than a 3D scene light or screen-wide grade. */
export function light(env: BlockEnv2d, p: Resolved<'light'>): BlockFx2d {
  const seed = env.seed;
  return sampler(env, (t) => {
    const frame = emptyFrame();
    const on = env.place(p.on);
    if (!on) return frame;
    const fade = envelope(t, env.life, p.in, p.out);
    const flicker = env.reducedMotion ? 1 : 1 - p.flicker * flickerAt(seed, t);
    frame.under.push(...softLight(on, p.radius, p.color, p.power * fade * flicker, 'light-halo'));
    return frame;
  });
}
