import type { Place, Resolved } from '../../../shared/fx/types.ts';
import { at, circle, clamp01, emptyFrame, line, pose, sampler } from '../code/math.ts';
import type { Point2d } from '../code/types.ts';
import type { BlockEnv2d, BlockFx2d } from '../blocks/types.ts';
import { ease, forward, quadratic, seconds, unit } from './math.ts';

const CASTER: Place = { base: 'caster', part: 'feet', offset: [0, 0, 0] };
const TRACE = 0.18;
const KNOCK = 0.25;

/** Temporary caster lunge, contact trace and target jolt; never relocates either token in model state. */
export function strike(env: BlockEnv2d, p: Resolved<'strike'>): BlockFx2d {
  const castForward = unit(env.forward);
  const feet: Place = { ...p.to, part: 'feet' };
  const hit = seconds(p.windup + p.lunge);
  const life = seconds(p.windup + p.lunge + p.recoil);
  const traceTime = Math.min(TRACE, p.recoil);
  return sampler(env, (t) => {
    const frame = emptyFrame();
    if (!(t < life)) return frame;
    const caster = env.figure?.(CASTER);
    const from = env.place(CASTER);
    const to = env.place(feet);
    if (!caster || !from || !to) return frame;
    const target = env.figure?.(p.to);
    const delta = { x: to.x - from.x, z: to.z - from.z };
    const distance = Math.hypot(delta.x, delta.z);
    const dir = unit(delta) ?? forward(castForward, caster.facing);
    const advance = Math.min(p.reach, Math.max(0, distance - caster.radius - (target?.radius ?? 0)));
    let along = 0;
    let hop = 0;
    if (t < p.windup) along = -p.back * ease('out', p.windup > 0 ? t / p.windup : 1);
    else if (t < hit) {
      const u = clamp01((t - p.windup) / p.lunge);
      // Back/elastic easing may overshoot visually; the body must still stop at base contact.
      along = -p.back + (p.back + advance) * clamp01(ease(p.ease, u));
      hop = p.hop * 4 * u * (1 - u);
    } else along = advance * (1 - ease('out', p.recoil > 0 ? (t - hit) / p.recoil : 1));
    if (!env.reducedMotion) {
      const motion = pose(caster.id);
      motion.offset = { x: dir.x * along, z: dir.z * along };
      motion.scale = 1 + Math.min(0.3, hop / Math.max(caster.radius, 0.1) * 0.15);
      frame.poses.push(motion);
      const dt = t - hit;
      if (target && p.knock > 0 && dt >= 0 && dt < KNOCK) {
        const v = dt / KNOCK;
        const knock = pose(target.id);
        const n = p.knock * (1 - v) * Math.exp(-6 * v);
        knock.offset = { x: dir.x * n, z: dir.z * n };
        frame.poses.push(knock);
      }
    }
    const age = t - hit;
    if (p.swing === 'none' || !(traceTime > 0) || age < 0 || !(age < traceTime)) return frame;
    const u = age / traceTime;
    // At reduced motion the trace remains at the actor's current model position.
    const chest = env.reducedMotion ? { ...from } : at(from, dir.x * along, dir.z * along);
    const side = { x: -dir.z, z: dir.x };
    const local = (f: number, s = 0): Point2d => at(chest, dir.x * f + side.x * s, dir.z * f + side.z * s);
    const r = Math.max(1, caster.radius * 3);
    let a: Point2d, b: Point2d, c: Point2d;
    if (p.swing === 'arc') {
      a = local(r * 0.2, r * 0.8);
      b = local(r * 1.2);
      c = local(r * 0.2, -r * 0.8);
    } else if (p.swing === 'thrust') {
      a = local(caster.radius);
      c = local(caster.radius + r * 1.4);
      b = { x: (a.x + c.x) / 2, z: (a.z + c.z) / 2 };
    } else {
      // The overhead component is flattened; a broad stroke and contact ring identify the slam.
      a = local(r * 0.2);
      b = local(r * 1.3);
      c = local(r);
    }
    const drawn = env.reducedMotion ? 1 : clamp01(u / 0.4);
    const points = Array.from({ length: 21 }, (_, i) => quadratic(a, b, c, drawn * i / 20));
    const alpha = 1 - ease('in', u);
    const opaque = p.style === 'ink' || p.style === 'solid' || p.style === 'smoke';
    const blend = opaque ? 'source-over' as const : 'lighter' as const;
    const width = Math.max(0.04, caster.radius * (p.swing === 'slam' ? 0.55 : 0.35));
    frame.over.push({ ...line(points, width, p.color, alpha, `strike-${p.swing}`), blend, glow: opaque ? 0 : width });
    frame.over.push({ ...line(points.map((p) => ({ ...p })), width * 0.3, p.color2, alpha * 0.8, 'strike-core'), blend });
    if (p.swing === 'slam') frame.over.push({ ...circle(c, caster.radius * (0.25 + 0.4 * u), width * 0.25, p.color, alpha * 0.7),
      blend, tag: 'strike-contact' });
    return frame;
  });
}
