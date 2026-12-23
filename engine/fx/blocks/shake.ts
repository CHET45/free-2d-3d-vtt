// The picture shakes and settles, with a seeded pattern that is the same on every screen
import { hash32, mulberry32 } from '../../../shared/rng.ts';
import type { BlockImpl } from './types.ts';

/** Power 1 moves the picture by this part of the smaller screen side. */
const REACH = 0.02;

/** Smooth seeded noise −1..1 along x, one value per whole step, per axis. */
function wobble(seed: number, axis: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = mulberry32(hash32(seed, axis, i))() * 2 - 1;
  const b = mulberry32(hash32(seed, axis, i + 1))() * 2 - 1;
  return a + (b - a) * f * f * (3 - 2 * f);
}

export const shake: BlockImpl<'shake'> = {
  create(env, p) {
    // the soft level never shakes the picture
    const still = env.level === 'soft';
    return {
      update(t, k) {
        if (still) return;
        const amp = p.power * REACH * (p.decay ? (1 - k) ** 2 : 1);
        const x = t * p.freq;
        env.screen.shake(wobble(env.inst.seed, 1, x) * amp, wobble(env.inst.seed, 2, x) * amp);
      },
      release() {},
    };
  },
};
