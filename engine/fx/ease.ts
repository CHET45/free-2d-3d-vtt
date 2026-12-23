// Easing curves by name, the same for blocks, code effects and aiming.
import type { Ease } from '../../shared/fx/vocab.ts';

const C1 = 1.70158;
const C3 = C1 + 1;
const ELASTIC = (2 * Math.PI) / 3;

/** u is clamped to 0..1; every curve maps 0 to 0 and 1 to 1. */
export function ease(name: Ease, u: number): number {
  const x = u <= 0 ? 0 : u >= 1 ? 1 : u;
  switch (name) {
    case 'in':
      return x * x;
    case 'out':
      return 1 - (1 - x) * (1 - x);
    case 'inOut':
      return x * x * (3 - 2 * x);
    case 'inBack':
      return C3 * x * x * x - C1 * x * x;
    case 'outBack':
      return 1 + C3 * (x - 1) ** 3 + C1 * (x - 1) ** 2;
    case 'outElastic':
      return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((10 * x - 0.75) * ELASTIC) + 1;
    case 'inExpo':
      return x === 0 ? 0 : 2 ** (10 * x - 10);
    case 'outExpo':
      return x === 1 ? 1 : 1 - 2 ** (-10 * x);
    case 'snap': {
      // the anime smear: still for four fifths, then the whole way at once
      if (x <= 0.8) return 0;
      const v = (x - 0.8) / 0.2;
      return 1 - (1 - v) ** 3;
    }
    default:
      return x;
  }
}
