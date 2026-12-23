// Daylight dims while the effects stay bright: one grade slot, written every frame
import type { BlockImpl } from './types.ts';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const grade: BlockImpl<'grade'> = {
  create(env, p) {
    const slot = env.grade.push();
    slot.sky = p.sky;
    return {
      update(t) {
        const rise = p.in > 0 ? clamp01(t / p.in) : 1;
        const fall = p.out > 0 ? clamp01((env.life - t) / p.out) : 1;
        slot.dim = p.dim * Math.min(rise, fall);
      },
      release() {
        slot.release();
      },
    };
  },
};
