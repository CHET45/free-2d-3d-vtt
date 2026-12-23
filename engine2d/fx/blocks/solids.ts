import { mulberry32 } from '../../../shared/rng.ts';
import type { Resolved } from '../../../shared/fx/types.ts';
import { TAU, at, circle, clamp01, emptyFrame, polar, sampler } from '../code/math.ts';
import type { Paint2d, Point2d } from '../code/types.ts';
import { blend, disc, eased, softLight, visibleCount } from './radial.ts';
import type { BlockEnv2d, BlockFx2d } from './types.ts';

/** Shards of a shattering solid, before the quality rule; as in the 3D block. */
const SHARDS = 24;
/** Seconds of one float up and down; as in the 3D block. */
const BOB_PERIOD = 2;
/** How much nearer to the eye a solid seems for each metre above the ground, and the most it may. */
const NEARER = 0.05;
const NEAREST = 1.6;

/**
 * «Фигура» from above: the outline of the solid on the ground, its top a little larger and lighter, and a shadow that
 * says how high it is. It stands where it was put; a lean moves the top along the aim.
 */
export function shape(env: BlockEnv2d, p: Resolved<'shape'>): BlockFx2d {
  const rand = mulberry32(env.seed);
  const anchor = env.place(p.on);
  const angle = p.spread > 0 ? rand() * TAU : 0;
  const foot = anchor && polar(anchor, p.spread > 0 ? p.spread * Math.sqrt(rand()) : 0, angle);
  const aim = env.forward ? Math.atan2(env.forward.x, env.forward.z) : 0;
  const shards = p.vanish === 'shatter'
    ? Array.from({ length: SHARDS }, () => ({ angle: rand() * TAU, far: 0.5 + rand() * 0.5, turn: rand() * TAU })) : [];
  const w = p.size, h = p.height;
  const round = p.form === 'sphere' || p.form === 'pillar' || p.form === 'spike';

  /** The outline about `c`, `k` times its size; `yaw` as the 3D page counts it: x to the side, z along the aim. */
  function outline(c: Point2d, yaw: number, k: number): Point2d[] {
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
    const put = (x: number, z: number): Point2d => at(c, (cos * x + sin * z) * k, (cos * z - sin * x) * k);
    if (round) return Array.from({ length: 28 }, (_, i) => put(Math.cos(i * TAU / 28) * w / 2, Math.sin(i * TAU / 28) * w / 2));
    // a hoop stands across the aim, a bar from above; leaning, it opens
    if (p.form === 'ring') {
      const open = Math.max(p.thick / 2, Math.abs(Math.sin(p.tilt)) * h / 2);
      return Array.from({ length: 28 }, (_, i) => put(Math.cos(i * TAU / 28) * w / 2, Math.sin(i * TAU / 28) * open));
    }
    const deep = (p.form === 'slab' ? p.thick : w) / 2;
    return [put(-w / 2, -deep), put(w / 2, -deep), put(w / 2, deep), put(-w / 2, deep)];
  }

  return sampler(env, (t) => {
    const frame = emptyFrame();
    if (!foot) return frame;
    const still = env.reducedMotion;
    const a = p.in > 0 ? clamp01(t / p.in) : 1;
    const v = p.out > 0 && Number.isFinite(env.life) ? clamp01((t - (env.life - p.out)) / p.out) : 0;
    let grow = 1, alpha = 1, up = p.lift;
    if (!still) up += p.bob * (0.5 - 0.5 * Math.cos(TAU * t / BOB_PERIOD));
    if (still) alpha = a;
    else if (p.appear === 'grow') grow = Math.max(0, eased('outBack', a));
    // out of the ground the solid shows from the middle outwards: only its top is above it at first
    else if (p.appear === 'rise') { grow = 0.35 + 0.65 * eased('out', a); alpha = clamp01(a * 3); }
    else if (p.appear === 'drop') { up += (h + 4) * (1 - eased('in', a)); alpha = clamp01(a * 3); }
    else if (p.appear === 'fade') alpha = a;
    else grow = 1 + 0.15 * (1 - a);
    if (still || p.vanish === 'fade') alpha *= 1 - v;
    else if (p.vanish === 'shrink') grow *= 1 - eased('in', v);
    else if (p.vanish === 'sink') { grow *= 1 - 0.65 * eased('in', v); alpha *= 1 - eased('in', v); }
    else alpha *= clamp01(1 - v * 3);

    const yaw = aim + p.yaw + (still ? 0 : p.spin * t);
    const lean = Math.sin(p.tilt) * h * grow;
    const top = at(foot, Math.sin(yaw) * lean, Math.cos(yaw) * lean);
    const near = Math.min(NEAREST, 1 + NEARER * Math.max(0, up));
    const nearTop = Math.min(NEAREST, 1 + NEARER * Math.max(0, up + (p.form === 'spike' ? 0 : h * 0.5)));
    const ink = { blend: blend(p.style), glow: env.quality === 'low' ? 0 : p.glow * w * 0.12 };
    const body = p.form === 'ring' ? 0 : 0.8;

    const reach = Math.max(w, p.form === 'slab' ? p.thick : 0) / 2 * grow;
    frame.under.push({ ...disc(at(foot, (up + h * 0.3) * 0.12, (up + h * 0.3) * 0.12), reach * 1.25, '#000000', alpha * 0.45 / near, 'shape-shadow'), soft: true });
    if (p.glow > 0 && env.quality !== 'low') frame.under.push(...softLight(foot, Math.max(w, h * 0.6) * 1.1 * grow, p.color, alpha * p.glow, 'shape-halo'));
    const solid = (points: Point2d[], color: string, power: number, tag: string): Paint2d =>
      ({ kind: 'path', points, closed: true, fill: true, width: 0, color, alpha: alpha * power, tag, ...ink });
    const rim = (points: Point2d[], width: number, color: string, power: number, tag: string): Paint2d =>
      ({ kind: 'path', points, closed: true, width, color, alpha: alpha * power, tag, ...ink });

    if (body > 0) frame.over.push(solid(outline(foot, yaw, grow * near), p.color, body, 'shape-body'));
    if (p.form === 'ring') {
      frame.over.push(rim(outline(top, yaw, grow * near), Math.max(0.03, p.thick), p.color, 0.9, 'shape-rim'));
    } else if (p.form === 'spike') {
      // the ridges run up to the point, which is what the eye looks down on
      const base = outline(foot, yaw, grow * near);
      for (let i = 0; i < base.length; i += 4) {
        frame.over.push({ kind: 'path', points: [base[i], top], width: Math.max(0.02, w * 0.03), color: p.color2, alpha: alpha * 0.55, tag: 'shape-ridge', ...ink });
      }
      frame.over.push(disc(top, w * 0.09 * grow, p.color2, alpha, 'shape-top'));
      frame.over.push(rim(base, Math.max(0.02, w * 0.04), p.color2, 0.8, 'shape-rim'));
    } else if (p.form === 'sphere') {
      frame.over.push(circle(foot, w / 2 * grow * near, Math.max(0.02, w * 0.05), p.color2, alpha * 0.8));
      frame.over.push({ ...disc(at(foot, -w * 0.13 * grow, -w * 0.13 * grow), w * 0.24 * grow, p.color2, alpha * 0.6, 'shape-top'), soft: true });
    } else {
      const lid = outline(top, yaw, grow * nearTop);
      frame.over.push(solid(lid, p.color2, 0.25, 'shape-top'), rim(lid, Math.max(0.02, Math.min(w, p.form === 'slab' ? p.thick * 3 : w) * 0.05), p.color2, 0.85, 'shape-rim'));
    }
    if (v > 0 && !still) {
      for (const s of shards.slice(0, visibleCount(shards.length, env))) {
        const c = polar(foot, Math.max(w, h) * (0.25 + 0.75 * v * s.far), s.angle);
        const size = Math.max(0.06, w * 0.08) * (1 - v * 0.5);
        frame.over.push({ kind: 'path', points: [0, 2.2, 4].map((d) => polar(c, size, s.turn + v * 4 + d)), closed: true, fill: true, width: 0,
          color: p.color, alpha: 1 - v, tag: 'shape-shard', ...ink });
      }
    }
    return frame;
  });
}
