import type { ResolvedCode } from '../../../shared/fx/types.ts';
import { mulberry32 } from '../../../shared/rng.ts';
import { TAU, circle, emptyFrame, envelope, polar, pose, sampler, smooth } from './math.ts';
import type { CodeEnv2d, CodeFx2d } from './types.ts';

export function dance(env: CodeEnv2d, p: ResolvedCode<'dance'>): CodeFx2d {
  const rand = mulberry32(env.seed);
  const seeds = Array.from({ length: p.sparks }, () => ({ a: rand() * TAU, r: 0.35 + rand() * 0.5, off: rand(), pace: 0.8 + rand() * 0.5 }));
  const spinAt = (t: number): number => {
    if (p.spin < 2) return 0;
    const phrase = (t * p.tempo) % p.spin;
    const spinTime = Math.min(2, p.spin);
    return TAU * smooth((phrase - (p.spin - spinTime)) / spinTime);
  };
  return sampler(env, (t) => {
    const frame = emptyFrame();
    const on = env.place(p.on);
    if (!on) return frame;
    const amp = envelope(t, env.life, p.in, p.out);
    const beat = t * p.tempo;
    const pulse = env.reducedMotion ? 0.5 : (1 - (beat % 1)) ** 2;
    const ring = circle(on, p.ring * (1 + 0.08 * pulse), p.ring * 0.1, p.color, (0.18 + 0.55 * pulse) * amp);
    ring.glow = env.quality === 'low' ? 0 : 0.12;
    frame.under.push(ring);
    const who = env.figure?.(p.on);
    if (who && !env.reducedMotion) {
      const motion = pose(who.id);
      let spin = spinAt(t);
      const fadeFrom = Math.max(0, env.life - p.out);
      if (Number.isFinite(env.life) && p.out > 0 && t >= fadeFrom) {
        // A whole turn is periodic; scaling its angle by amp would turn the 2π→0 wrap into a snap.
        // At removal, settle the orientation at the start of the fade by its shortest turn to rest.
        const start = spinAt(fadeFrom);
        const shortest = start > Math.PI ? start - TAU : start;
        spin = shortest * (1 - smooth((t - fadeFrom) / (env.life - fadeFrom)));
      }
      // Preserve the shared yaw direction through the Canvas-positive pose contract.
      const yaw = Math.sin(Math.PI * beat) * p.sway * amp + spin;
      motion.rotation = yaw === 0 ? 0 : -yaw;
      motion.scale = 1 + Math.min(0.3, p.bounce / Math.max(0.1, who.radius) * 0.25) * Math.abs(Math.sin(Math.PI * beat)) * amp;
      frame.poses.push(motion);
    }
    const time = env.reducedMotion ? 0 : t;
    seeds.forEach((s, i) => {
      if (env.quality === 'low' && i % 2) return;
      const u = (time / 1.6 * s.pace + s.off) % 1;
      const pos = polar(on, p.ring * s.r * (1 + 0.12 * u), s.a + time * 0.7 * s.pace);
      const r = 0.07 * (0.4 + Math.sin(Math.PI * u));
      frame.over.push({ kind: 'ellipse', at: pos, rx: r, rz: r, rotation: 0, color: p.color2,
        alpha: Math.sin(Math.PI * u) * amp, glow: env.quality === 'low' ? 0 : 0.1, blend: 'lighter' });
    });
    return frame;
  });
}
