// At the feet of a figurine: where a thing its hand lets go of may lie. Pure.

import type { Vec3 } from '../model.ts';

/** Metres from the middle of a figurine of one cell to what lies at its feet: past its rim, or it would lie under it out of reach. */
export const FEET = 0.9;
const SIDES = 8;

/** The spots round a figurine at `p`, `r` off its middle: the side of `press` first, then those next to it on both sides, the far side last. */
export function feetSpots(p: Readonly<Vec3>, press: Readonly<Vec3> | null, r: number): Vec3[] {
  const [dx, dz] = press === null ? [0, 0] : [press[0] - p[0], press[2] - p[2]];
  const to = Math.hypot(dx, dz) < 0.05 ? 0 : Math.atan2(dz, dx);
  const round = (n: number): number => Math.round(n * 1000) / 1000;
  return Array.from({ length: SIDES }, (_, i) => {
    const a = to + (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2) * ((2 * Math.PI) / SIDES);
    return [round(p[0] + Math.cos(a) * r), p[1], round(p[2] + Math.sin(a) * r)];
  });
}
