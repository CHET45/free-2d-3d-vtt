import type { ResolvedCode } from '../../../shared/fx/types.ts';
import { TAU, at, clamp01, emptyFrame, line, polar, sampler } from './math.ts';
import type { CodeEnv2d, CodeFx2d } from './types.ts';

/** Seconds between two gates starting to rise, and the time they take to sink at the end; as in the 3D twin. */
const STAGGER = 0.08;
const SINK = 0.8;

/** The ring of gates from above: each a lintel across the way in, on two posts, larger as it comes out of the ground. */
export function gateRing(env: CodeEnv2d, p: ResolvedCode<'gate-ring'>): CodeFx2d {
  // resolved once: the ring stays where it was raised
  const anchor = env.place(p.on);
  const centre = anchor && { ...anchor };
  const half = p.height * 0.5;
  const thick = p.height * 0.084;
  return sampler(env, (t) => {
    const frame = emptyFrame();
    if (!centre) return frame;
    const sink = Number.isFinite(env.life) ? clamp01((env.life - t) / SINK) : 1;
    for (let i = 0; i < p.count; i++) {
      const up = clamp01((t - i * STAGGER) / p.rise);
      const shown = (1 - (1 - up) ** 2) * sink;
      if (shown <= 0) continue;
      const a = i * TAU / p.count;
      const on = polar(centre, p.radius, a);
      const k = env.reducedMotion ? 1 : 0.4 + 0.6 * shown;
      const end = (side: number, r: number) => at(on, -Math.sin(a) * side * r * k, Math.cos(a) * side * r * k);
      const beam = [end(-1, half), end(1, half)];
      const shade = line(beam.map((q) => at(q, p.height * 0.08, p.height * 0.08)), thick * 1.6 * k, '#000000', 0.35 * shown, 'gate-shadow');
      frame.under.push(shade);
      frame.over.push(line(beam, thick * k, p.color, 0.95 * shown, 'gate'));
      for (const side of [-1, 1]) {
        const post = end(side, half * 0.8);
        frame.over.push({ kind: 'ellipse', at: post, rx: thick * 0.75 * k, rz: thick * 0.75 * k, rotation: 0, color: p.color, alpha: shown, tag: 'gate-post' });
      }
    }
    return frame;
  });
}
