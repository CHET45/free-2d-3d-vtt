import { hash32, mulberry32 } from '../../../shared/rng.ts';
import type { Place, Resolved } from '../../../shared/fx/types.ts';
import { TAU, at, clamp01, emptyFrame, pose, sampler } from '../code/math.ts';
import type { BlockEnv2d, BlockFx2d } from '../blocks/types.ts';
import { ease, forward, unit } from './math.ts';

const PEAK = 0.15;
const SHUDDER_HZ = 30;

/** Follow a visible token, return temporary pose changes and an over-token flare. */
export function react(env: BlockEnv2d, p: Resolved<'react'>): BlockFx2d {
  const seed = env.seed;
  const castForward = unit(env.forward);
  const feet: Place = { ...p.on, part: 'feet' };
  return sampler(env, (t) => {
    const frame = emptyFrame();
    if (!(t < p.dur)) return frame;
    const who = env.figure?.(p.on);
    const on = env.place(feet);
    if (!who || !on) return frame;
    const k = clamp01(t / Math.max(p.dur, 1e-8));
    const level = clamp01(k < PEAK ? k / PEAK : 1 - ease(p.ease, (k - PEAK) / (1 - PEAK)));
    const motion = pose(who.id);
    if (!env.reducedMotion) {
      const fwd = forward(castForward, who.facing);
      // A hidden caster must not prevent a visible target's flash/hide or invent a push direction.
      const from = p.push !== 0 ? env.place(p.from) : null;
      if (from) {
        const away = unit({ x: on.x - from.x, z: on.z - from.z }) ?? fwd;
        motion.offset = { x: away.x * p.push * level, z: away.z * p.push * level };
      }
      if (p.shake > 0) {
        const rand = mulberry32(hash32(seed, Math.floor(t * SHUDDER_HZ)));
        const amp = p.shake * (1 - k);
        const right = { x: -fwd.z, z: fwd.x };
        const rx = (rand() * 2 - 1) * amp;
        const rz = (rand() * 2 - 1) * amp;
        motion.offset.x += right.x * rx + fwd.x * rz;
        motion.offset.z += right.z * rx + fwd.z * rz;
      }
      // Top-down footprints retain the 3D squash's horizontal scale; lift is a bounded enlargement.
      const lift = Math.min(0.3, p.lift / Math.max(who.radius, 0.1) * 0.15) * level;
      motion.scale = Math.max(0.6, Math.min(1.6, (1 - p.squash * level / 2) * (1 + lift)));
      // Positive shared yaw turns opposite to Canvas rotation on the XZ map.
      const yaw = TAU * p.spin * ease(p.ease, k);
      motion.rotation = yaw === 0 ? 0 : -yaw;
    }
    if (p.hide) motion.opacity = 0;
    frame.poses.push(motion);
    if (p.flash > 0 && level > 0) {
      const centre = at(on, motion.offset.x, motion.offset.z);
      const radius = Math.max(0.05, who.radius) * 1.5 * motion.scale;
      frame.over.push({ kind: 'ellipse', at: centre, rx: radius, rz: radius, rotation: 0,
        color: p.color, alpha: p.flash * level, glow: radius * 0.65, blend: 'lighter', tag: 'react-flash' });
    }
    return frame;
  });
}
