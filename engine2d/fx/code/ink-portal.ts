import type { ResolvedCode } from '../../../shared/fx/types.ts';
import { mulberry32 } from '../../../shared/rng.ts';
import { HAND } from '../../../shared/objects/carry.ts';
import { TAU, at, clamp01, emptyFrame, pose, sampler, smooth } from './math.ts';
import type { CodeEnv2d, CodeFx2d } from './types.ts';

export function inkPortal(env: CodeEnv2d, p: ResolvedCode<'ink-portal'>): CodeFx2d {
  const rand = mulberry32(env.seed);
  const edge = Array.from({ length: 64 }, () => 0.88 + rand() * 0.12);
  return sampler(env, (t) => {
    const frame = emptyFrame();
    const on = env.place(p.on);
    if (!on) return frame;
    const who = env.figure?.(p.on);
    const facing = who?.facing ?? 0;
    const forward = { x: Math.sin(facing), z: Math.cos(facing) };
    const side = { x: -forward.z, z: forward.x };
    const centre = at(on, -forward.x * p.back, -forward.z * p.back);
    if (p.hand) {
      centre.x += side.x * HAND.side + forward.x * HAND.forward;
      centre.z += side.z * HAND.side + forward.z * HAND.forward;
    }
    const open = Math.min(smooth(t / p.open), Number.isFinite(env.life) ? smooth((env.life - t) / p.close) : 1);
    const radius = p.width / 2 * open;
    const cos = Math.cos(facing), sin = Math.sin(facing);
    const local = (x: number, z: number) => at(centre, cos * x + sin * z, -sin * x + cos * z);
    const points = edge.map((r, i) => local(Math.cos(i * TAU / edge.length) * radius * r,
      Math.sin(i * TAU / edge.length) * radius * r * p.tall));
    const layer = p.hand ? frame.over : frame.under;
    layer.push({ kind: 'path', points, width: 0.06, fill: true, closed: true, color: p.color, alpha: open, tag: 'portal' });
    layer.push({ kind: 'ellipse', at: centre, rx: radius * 0.78, rz: radius * 0.78 * p.tall,
      rotation: -facing, color: p.color2, alpha: 0.75 * open, tag: 'portal-wash' });
    if (p.frame) {
      const w = p.width / 2;
      const h = w * p.tall;
      layer.push({ kind: 'path', points: [local(-w, -h), local(w, -h), local(w, h), local(-w, h)],
        closed: true, width: 0.035, color: p.color, alpha: open, tag: 'portal-frame' });
    }
    if (who && p.pass !== 'none') {
      const step = smooth((t - p.open * 0.7) / p.walk);
      const inside = p.pass === 'in' ? step : 1 - step;
      const motion = pose(who.id);
      motion.scale = 1 - 0.65 * inside;
      motion.opacity = 1 - clamp01((inside - 0.6) / 0.4);
      motion.hideChrome = motion.opacity <= 0;
      if (!env.reducedMotion) motion.offset = { x: (centre.x - on.x) * inside, z: (centre.z - on.z) * inside };
      frame.poses.push(motion);
    }
    return frame;
  });
}
