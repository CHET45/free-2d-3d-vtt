import type { ResolvedCode } from '../../../shared/fx/types.ts';
import { at, direction, emptyFrame, envelope, line, sampler, smooth } from './math.ts';
import type { CodeEnv2d, CodeFx2d } from './types.ts';

export function spectralClaw(env: CodeEnv2d, p: ResolvedCode<'spectral-claw'>): CodeFx2d {
  return sampler(env, (t) => {
    const frame = emptyFrame();
    const on = env.place(p.on);
    const from = env.place(p.from);
    if (!on) return frame;
    const facing = env.figure?.(p.on)?.facing ?? 0;
    const dir = from ? direction(from, on, facing) : { x: Math.sin(facing), z: Math.cos(facing) };
    const local = (x: number, z: number) => at(on, (dir.x * x - dir.z * z) * p.size, (dir.z * x + dir.x * z) * p.size);
    const life = envelope(t, env.life, 0.12, 0.2);
    const opening = smooth(t / 0.15) * (1 - smooth((t - p.strike - 0.35) / 0.2));
    frame.under.push({ ...line([local(-0.8, -0.32 * opening), local(-0.8, 0.32 * opening)],
      0.08, p.color, opening * life, 'rift'), glow: 0.12 });
    const swipe = env.reducedMotion ? 1 : smooth((t - (p.strike - 0.09)) / 0.11);
    const paw = life * (1 - smooth((t - p.strike - 0.2) / 0.3));
    const x = -0.65 + 0.8 * swipe;
    if (!env.reducedMotion) {
      frame.over.push({ kind: 'path', points: [local(x - 0.3, -0.18), local(x, -0.23), local(x + 0.28, 0), local(x, 0.23), local(x - 0.3, 0.18)],
        closed: true, fill: true, width: 0.04, color: p.body, alpha: paw, tag: 'paw' });
    }
    const draw = smooth((t - (p.strike - 0.05)) / 0.1);
    const fade = 1 - smooth((t - p.strike - 0.15) / 0.4);
    for (const i of [-1, 0, 1]) {
      frame.over.push({ ...line([local(-0.45, i * 0.2 + 0.2), local(-0.45 + 0.85 * draw, i * 0.2 - 0.18 * draw)],
        0.055 * p.size, p.color, draw * fade * life, 'scratch'), glow: 0.1, blend: 'lighter' });
    }
    return frame;
  });
}
