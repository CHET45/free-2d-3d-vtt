// The whole screen flashes: a colour that fades, an inverted impact frame, or darkened edges
import type { BlockImpl } from './types.ts';

/** Strongest flash on the soft level. */
const SOFT_POWER = 0.3;
/** The impact frame is a jolt, never a strobe. */
const IMPACT_MAX = 0.2;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export const flash: BlockImpl<'flash'> = {
  create(env, p) {
    const soft = env.level === 'soft';
    const power = soft ? Math.min(p.power, SOFT_POWER) : p.power;
    // soft turns the inverted frame into a plain white fade
    const impact = p.mode === 'impact' && !soft;
    const color = p.mode === 'impact' ? '#ffffff' : p.color;
    return {
      update(t) {
        const rise = p.in > 0 ? clamp01(t / p.in) : 1;
        const fall = p.out > 0 ? clamp01((env.life - t) / p.out) : 1;
        const level = Math.min(rise, fall);
        if (impact) {
          if (level > 0.5 && t < IMPACT_MAX) env.screen.impact();
          return;
        }
        const alpha = power * level;
        if (alpha <= 0) return;
        env.screen.draw((g, w, h) => {
          g.globalAlpha = alpha;
          if (p.mode === 'vignette') {
            const half = Math.hypot(w, h) / 2;
            const grad = g.createRadialGradient(w / 2, h / 2, half * 0.55, w / 2, h / 2, half);
            grad.addColorStop(0, rgba(color, 0));
            grad.addColorStop(1, color);
            g.fillStyle = grad;
          } else g.fillStyle = color;
          g.fillRect(0, 0, w, h);
        });
      },
      release() {},
    };
  },
};
