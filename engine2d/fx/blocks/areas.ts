import type { ResolvedArea } from '../../../shared/fx/geometry.ts';
import type { Resolved } from '../../../shared/fx/types.ts';
import { mulberry32 } from '../../../shared/rng.ts';
import { clamp01, circle, emptyFrame, line, sampler, TAU } from '../code/math.ts';
import type { Paint2d, Point2d } from '../code/types.ts';
import type { BlockEnv2d, BlockFx2d } from './types.ts';

interface Footprint {
  shape: 'circle' | 'cone' | 'line' | 'rect';
  at: Point2d;
  angle: number;
  r: number;
  inner: number;
  len: number;
  w: number;
  half: number;
}
type Pattern = Resolved<'area'>['pattern'] | Resolved<'dome'>['pattern'];

const out = (a: number) => 1 - (1 - a) ** 2;
const progress = (t: number, duration: number) => duration > 0 ? clamp01(t / duration) : 1;
const disappearance = (t: number, env: BlockEnv2d, duration: number) =>
  Number.isFinite(env.life) && duration > 0 ? clamp01((t - env.life + duration) / duration) : 0;

function footprint(a: ResolvedArea | null | undefined, at: Point2d, r: number, inner = 0): Footprint {
  const f: Footprint = { shape: 'circle', at, angle: 0, r, inner, len: 0, w: 0, half: 0 };
  if (!a) return f;
  f.shape = a.shape;
  if (a.shape === 'circle') { f.at = { x: a.c[0], z: a.c[2] }; f.r = a.r; return f; }
  const origin = a.shape === 'cone' ? a.apex : a.shape === 'line' ? a.from : a.c;
  f.at = { x: origin[0], z: origin[2] };
  f.angle = Math.atan2(a.dir[1], a.dir[0]);
  f.len = a.len;
  if (a.shape === 'cone') { f.r = a.len; f.half = a.half; }
  else { f.w = a.w; f.r = Math.max(a.len, a.w); }
  return f;
}

function scaled(f: Footprint, scale: number): Footprint {
  return { ...f, r: f.r * scale, inner: f.inner * scale, len: f.len * scale, w: f.w * scale };
}

function world(f: Footprint, p: Point2d): Point2d {
  const c = Math.cos(f.angle); const s = Math.sin(f.angle);
  return { x: f.at.x + p.x * c - p.z * s, z: f.at.z + p.x * s + p.z * c };
}

/** Clearance includes half the pattern stroke, so round joins/caps stay within the footprint. */
function contains(f: Footprint, p: Point2d, margin: number): boolean {
  if (f.shape === 'circle' || f.shape === 'cone') {
    const r = Math.hypot(p.x, p.z);
    if (r > f.r - margin) return false;
    if (f.inner > 0 && r < f.inner + margin) return false;
    return f.shape === 'circle' || p.x * Math.sin(f.half) - Math.abs(p.z) * Math.cos(f.half) >= margin;
  }
  const lo = f.shape === 'line' ? 0 : -f.len / 2;
  return p.x >= lo + margin && p.x <= lo + f.len - margin && Math.abs(p.z) <= f.w / 2 - margin;
}

function outline(f: Footprint, n: number): Point2d[] {
  if (f.shape === 'circle') return Array.from({ length: n + 1 }, (_, i) => ({ x: f.r * Math.cos(TAU * i / n), z: f.r * Math.sin(TAU * i / n) }));
  if (f.shape === 'cone') return [{ x: 0, z: 0 }, ...Array.from({ length: n + 1 }, (_, i) => {
    const a = -f.half + 2 * f.half * i / n;
    return { x: f.r * Math.cos(a), z: f.r * Math.sin(a) };
  }), { x: 0, z: 0 }];
  const lo = f.shape === 'line' ? 0 : -f.len / 2;
  return [{ x: lo, z: -f.w / 2 }, { x: lo + f.len, z: -f.w / 2 }, { x: lo + f.len, z: f.w / 2 }, { x: lo, z: f.w / 2 }, { x: lo, z: -f.w / 2 }];
}

function partial(points: Point2d[], fraction: number): Point2d[] {
  if (fraction >= 1) return points;
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.z - points[i].z));
  let left = lengths.reduce((a, b) => a + b, 0) * fraction;
  const result = [points[0]];
  for (let i = 0; i < lengths.length && left > 0; i++) {
    const k = Math.min(1, left / lengths[i]);
    result.push({ x: points[i].x + (points[i + 1].x - points[i].x) * k, z: points[i].z + (points[i + 1].z - points[i].z) * k });
    left -= lengths[i];
  }
  return result;
}

function fill(f: Footprint, color: string, alpha: number, tag: string, n: number): Paint2d {
  if (f.shape === 'circle') {
    if (f.inner > 0) return { ...circle(f.at, (f.r + f.inner) / 2, f.r - f.inner, color, alpha), tag };
    return { kind: 'ellipse', at: { ...f.at }, rx: f.r, rz: f.r, rotation: 0, color, alpha, tag };
  }
  return { kind: 'path', points: outline(f, n).map((q) => world(f, q)), width: 0, fill: true, closed: true, color, alpha, tag };
}

function edges(f: Footprint, color: string, alpha: number, fraction: number, tag: string, n: number): Paint2d[] {
  const width = Math.min(0.12, 0.025 + f.r * 0.012);
  if (fraction <= 0) return [];
  if (f.shape === 'circle') return [f.r, ...(f.inner > 0 ? [f.inner] : [])].map((r) => ({
    ...circle(f.at, r, width, color, alpha), start: -Math.PI / 2, end: -Math.PI / 2 + fraction * TAU, tag,
  }));
  return [{ ...line(partial(outline(f, n), fraction).map((q) => world(f, q)), width, color, alpha), tag }];
}

/** Normalized procedural linework, generated once per instance rather than at each seek. */
function patternPaths(pattern: Pattern, random: () => number): Point2d[][] {
  const paths: Point2d[][] = [];
  const point = (r: number, a: number) => ({ x: Math.cos(a) * r, z: Math.sin(a) * r });
  const ring = (r: number, n = 64) => Array.from({ length: n + 1 }, (_, i) => point(r, TAU * i / n));
  switch (pattern) {
    case 'plain': break;
    case 'grid':
      for (let i = -4; i <= 4; i++) paths.push([{ x: i / 4, z: -1 }, { x: i / 4, z: 1 }], [{ x: -1, z: i / 4 }, { x: 1, z: i / 4 }]);
      break;
    case 'sigil':
      paths.push(ring(0.8), ring(0.65));
      for (let j = 0; j < 2; j++) paths.push(Array.from({ length: 4 }, (_, i) => point(0.62, TAU * i / 3 + j * Math.PI)));
      for (let i = 0; i < 8; i++) paths.push([point(0.81, TAU * i / 8), point(0.94, TAU * i / 8)]);
      break;
    case 'cracks':
      for (let i = 0; i < 16; i++) {
        const a = random() * TAU; const path = [point(0.08 + random() * 0.18, a)];
        for (let j = 1; j <= 5; j++) path.push(point(0.15 + j * 0.16, a + (random() - 0.5) * 0.3));
        paths.push(path);
      }
      break;
    case 'ripples':
      for (let i = 1; i < 6; i++) paths.push(ring(i / 6));
      break;
    case 'runes':
      for (let i = 0; i < 16; i++) {
        const a = TAU * i / 16; const q = point(0.78, a);
        const turn = (x: number, z: number) => ({ x: q.x + x * Math.cos(a) - z * Math.sin(a), z: q.z + x * Math.sin(a) + z * Math.cos(a) });
        const h = 0.06 + random() * 0.04;
        paths.push([turn(-h, 0.03), turn(h, 0.03), turn(0, -0.035), turn(-h, -0.035)]);
      }
      break;
    case 'flames':
      for (let i = 0; i < 24; i++) {
        const a = TAU * i / 24; const h = 0.1 + random() * 0.2;
        paths.push(Array.from({ length: 9 }, (_, j) => point(0.68 + h * j / 8, a + Math.sin(j * 0.65) * 0.045)));
      }
      break;
    case 'pool':
      for (let i = 1; i <= 5; i++) {
        const phase = random() * TAU;
        paths.push(Array.from({ length: 65 }, (_, j) => { const a = TAU * j / 64; return point(i / 6 * (0.95 + 0.05 * Math.sin(a * 5 + phase)), a); }));
      }
      break;
    case 'hex':
      for (let x = -6; x <= 6; x++) for (let z = -5; z <= 5; z++) {
        const cx = x * 0.18; const cz = (z + (x & 1) * 0.5) * Math.sqrt(3) * 0.12;
        paths.push(Array.from({ length: 7 }, (_, j) => ({ x: cx + Math.cos(j * TAU / 6) * 0.12, z: cz + Math.sin(j * TAU / 6) * 0.12 })));
      }
      break;
    case 'veil':
      for (let i = -8; i <= 8; i++) paths.push(Array.from({ length: 41 }, (_, j) => ({ x: j / 20 - 1, z: i / 6 + Math.sin(j / 5 + i) * 0.08 })));
      break;
  }
  return paths;
}

/** Reject pieces at the boundary, then join only segments whose complete stroke is inside.
 * Every footprint is convex except the ring's hole; test its closest segment point separately. */
function paintPattern(f: Footprint, paths: Point2d[][], angle: number, color: string, alpha: number, tag: string): Paint2d[] {
  const width = Math.min(0.045, f.r * 0.014);
  const margin = width / 2 + 1e-6;
  const c = Math.cos(angle); const s = Math.sin(angle);
  const cx = f.shape === 'line' ? f.len / 2 : f.shape === 'cone' ? f.len * 0.4 : 0;
  const result: Paint2d[] = [];
  for (const path of paths) {
    const points = path.map((p) => ({ x: cx + (p.x * c - p.z * s) * f.r, z: (p.x * s + p.z * c) * f.r }));
    let active: Point2d[] = [];
    const flush = () => { if (active.length > 1) result.push(line(active.map((q) => world(f, q)), width, color, alpha, tag)); active = []; };
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]; const b = points[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / Math.max(f.r / 48, 0.001)));
      for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
        const k = j / steps; const q = { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
        if (!contains(f, q, margin)) { flush(); continue; }
        const previous = active.at(-1);
        if (previous && f.inner > 0) {
          const dx = q.x - previous.x; const dz = q.z - previous.z; const d2 = dx * dx + dz * dz;
          const near = d2 > 0 ? clamp01(-(previous.x * dx + previous.z * dz) / d2) : 0;
          if (Math.hypot(previous.x + dx * near, previous.z + dz * near) < f.inner + margin) flush();
        }
        active.push(q);
      }
    }
    flush();
  }
  return result;
}

function style(drawings: Paint2d[], kind: Resolved<'area'>['style']): void {
  const additive = ['energy', 'light', 'fire', 'lightning'].includes(kind);
  for (const p of drawings) {
    p.blend = additive ? 'lighter' : 'source-over';
    if (p.tag?.endsWith('edge') && additive) p.glow = 0.08;
  }
}

export function area(env: BlockEnv2d, p: Resolved<'area'>): BlockFx2d {
  const aimed = p.shape === 'aim' ? env.area : null;
  const paths = patternPaths(p.pattern, mulberry32(env.seed));
  return sampler(env, (t) => {
    const anchor = aimed ? { x: 0, z: 0 } : env.place(p.on);
    if (!anchor) return emptyFrame();
    const a = progress(t, p.in); const v = disappearance(t, env, p.out);
    if (a <= 0) return emptyFrame();
    const growing = p.appear === 'grow' ? out(a) : 1;
    // Burn consumes radial bands inward; the empty centre of a ring expands as it burns.
    const shrinking = p.vanish === 'shrink' ? 1 - v * v : p.vanish === 'burn' ? 1 - v : 1;
    const base = footprint(aimed, anchor, p.radius, p.shape === 'ring' ? Math.max(0, p.radius - p.width) : 0);
    const f = scaled(base, growing * shrinking);
    if (p.vanish === 'burn' && base.inner > 0) f.inner = (base.inner + base.r * v) * growing;
    if (!(f.r > 1e-5) || f.inner >= f.r) return emptyFrame();
    const pulse = !env.reducedMotion && p.pulse > 0 ? 1 - 0.35 * (0.5 - 0.5 * Math.cos(TAU * p.pulse * t)) : 1;
    const alpha = (p.appear === 'fade' ? a : 1) * (p.vanish === 'fade' ? 1 - v : 1) * pulse;
    const draw = p.appear === 'draw' ? out(a) : 1;
    const n = env.quality === 'low' ? 32 : 96;
    const under = [fill(f, p.color, p.fill * alpha * (p.appear === 'draw' ? a : 1), 'area-fill', n), ...edges(f, p.color, p.edge * alpha, draw, 'area-edge', n)];
    if (env.quality !== 'low') under.push(...paintPattern(f, paths, env.reducedMotion ? 0 : p.spin * t, p.color2, p.fill * alpha * (p.appear === 'draw' ? a : 1), 'area-pattern'));
    style(under, p.style);
    return { under, over: [], poses: [] };
  });
}

/** Of the shell's opacity: what lies on the map under the figurines, and the film over them. */
const DOME_FLOOR = 0.6;
const DOME_FILM = 0.15;

/**
 * A shell projected onto the map. It colours the ground and leaves only a film over the figurines: seen from above, a
 * shell as solid as the 3D one would hide the fight inside it for as long as it stands. full/closed/dim require a 3D eye and do not alter visibility here. */
export function dome(env: BlockEnv2d, p: Resolved<'dome'>): BlockFx2d {
  const random = mulberry32(env.seed);
  const paths = patternPaths(p.pattern, random);
  const shards = Array.from({ length: 32 }, () => ({ a: random() * TAU, r: 0.4 + random() * 0.55, speed: 0.5 + random() * 0.8, turn: random() * TAU }));
  return sampler(env, (t) => {
    const anchor = env.place(p.on); if (!anchor) return emptyFrame();
    const a = progress(t, p.in); const v = disappearance(t, env, p.out);
    if (a <= 0) return emptyFrame();
    const grow = p.appear === 'grow' ? out(a) : p.appear === 'drop' ? Math.sqrt(Math.max(0, 1 - (1 - a) ** 2)) : 1;
    const sink = p.vanish === 'sink' ? Math.sqrt(Math.max(0, 1 - v ** 4)) : 1;
    const f = footprint(null, anchor, p.radius * grow * sink);
    if (!(f.r > 1e-5)) return emptyFrame();
    const fade = (p.appear === 'fade' ? a : 1) * (1 - v);
    const under: Paint2d[] = [];
    const over: Paint2d[] = [];
    const lay = (ink: Paint2d): void => {
      under.push({ ...ink, alpha: ink.alpha * DOME_FLOOR });
      over.push({ ...ink, alpha: ink.alpha * DOME_FILM });
    };
    if (p.appear === 'weave' && a < 1 && !env.reducedMotion) {
      // Narrow concentric bands fill the shell as the weave closes.
      for (let i = 1; i <= 12; i++) lay({ ...circle(anchor, f.r * (i - 0.5) / 12, f.r / 12 * a, p.color, p.opacity * fade), tag: 'dome-fill' });
    } else lay(fill(f, p.color, p.opacity * fade * (p.appear === 'weave' ? a : 1), 'dome-fill', 64));
    const reveal = p.appear === 'weave' ? a : 1;
    over.push(...edges(f, p.color2, p.opacity * fade * reveal, 1, 'dome-edge', 64));
    if (env.quality !== 'low') over.push(...paintPattern(f, paths, env.reducedMotion ? 0 : t * 0.08, p.color2, p.opacity * fade * reveal, 'dome-pattern'));
    for (const ink of [...under, ...over]) ink.blend = 'source-over';
    if (p.style === 'energy' || p.style === 'fire' || p.style === 'light' || p.style === 'lightning') {
      for (const ink of over) if (ink.tag === 'dome-edge') ink.glow = 0.12;
    }
    if (p.vanish === 'shatter' && v > 0 && !env.reducedMotion) {
      for (const shard of shards.slice(0, env.quality === 'low' ? 10 : 32)) {
        const r = p.radius * (shard.r + shard.speed * v);
        const at = { x: anchor.x + Math.cos(shard.a) * r, z: anchor.z + Math.sin(shard.a) * r };
        const size = p.radius * 0.04 * (1 - v * 0.5);
        const points = Array.from({ length: 3 }, (_, i) => ({ x: at.x + Math.cos(shard.turn + v * 2 + i * TAU / 3) * size, z: at.z + Math.sin(shard.turn + v * 2 + i * TAU / 3) * size }));
        over.push({ kind: 'path', points, width: 0, fill: true, closed: true, color: p.color, alpha: p.opacity * (1 - v), tag: 'dome-shard' });
      }
    }
    return { under, over, poses: [] };
  });
}
