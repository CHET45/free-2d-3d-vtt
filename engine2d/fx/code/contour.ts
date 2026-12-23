import type { ResolvedCode } from '../../../shared/fx/types.ts';
import { TAU, circle, emptyFrame, envelope, sampler } from './math.ts';
import type { CodeEnv2d, CodeFx2d } from './types.ts';

export function contour(env: CodeEnv2d, p: ResolvedCode<'contour'>): CodeFx2d {
  return sampler(env, (t) => {
    const frame = emptyFrame();
    const on = env.place(p.on);
    if (!on) return frame;
    const radius = (env.figure?.(p.on)?.radius ?? 0.6) + p.width / 2;
    const breath = env.reducedMotion ? 1 : 0.85 + 0.15 * Math.cos(TAU * p.pulse * t);
    const alpha = envelope(t, env.life, p.in, p.out) * p.power * breath;
    const rim = circle(on, radius, p.width, p.color, 0.35 * alpha);
    rim.glow = env.quality === 'low' ? 0 : p.width;
    frame.over.push(rim);
    const count = env.quality === 'low' ? 4 : 8;
    for (let i = 0; i < count; i++) {
      const a = i * TAU / count + (env.reducedMotion ? 0 : t * p.speed * 1.8);
      frame.over.push({ kind: 'arc', at: { ...on }, radius, width: p.width * 0.4,
        start: a, end: a + TAU / count * 0.5, color: p.color2, alpha: 0.75 * alpha,
        glow: env.quality === 'low' ? 0 : p.width * 0.7, blend: 'lighter' });
    }
    return frame;
  });
}
