// At the feet of a figurine and within its reach: where a thing its hand lets go of may lie. Pure.

import type { Vec3 } from '../model.ts';

/** Metres from the middle of a figurine of one cell to what lies at its feet: past its rim, or it would lie under it out of reach. */
export const FEET = 0.9;
const SIDES = 8;
/** Two things nearer than this are one on top of the other; a thing nearer than this to a figurine lies under its disc. */
export const APART = { thing: 0.3, figure: 0.75 } as const;

/** How far off the middle of a figurine of this size its feet are. */
export const feetOf = (scale: number | undefined): number => FEET * Math.max(1, scale ?? 1);

/** Metres from a figurine of one cell to where its hand puts a thing down or hands it over; further off it throws. */
export const REACH = 3;
/** How high over the feet and how far under them the hand gets, metres. */
const REACH_UP = 2;
/** How high over the feet it gets for what it takes, metres: a shelf over the head, and still not the next storey. */
const TAKE_UP = 2.4;

/** How far the hand of a figurine of this size gets. */
export const reachOf = (scale: number | undefined): number => REACH + feetOf(scale) - FEET;

/** Whether the hand of a figurine at `from` gets to a spot; a big one gets further, and a big one `to` whom it gives stands wider. */
export function reaches(from: Readonly<Vec3>, spot: Readonly<Vec3>, scale?: number, to?: number): boolean {
  const far = reachOf(scale) + feetOf(to) - FEET;
  return Math.hypot(spot[0] - from[0], spot[2] - from[2]) <= far + 0.01 && Math.abs(spot[1] - from[1]) <= REACH_UP * Math.max(1, scale ?? 1);
}

/**
 * Whether the hand of a figurine at `from` gets to a thing whose bottom is at `spot`, to take it, or, `holder` given, to
 * the figurine of that size that stands at `spot` with the thing in its hand: as far to the side as `reaches`, a little higher.
 */
export function takes(from: Readonly<Vec3>, spot: Readonly<Vec3>, scale?: number, holder?: number): boolean {
  const far = reachOf(scale) + feetOf(holder) - FEET;
  const tall = Math.max(1, scale ?? 1, holder ?? 1);
  const up = spot[1] - from[1];
  return Math.hypot(spot[0] - from[0], spot[2] - from[2]) <= far + 0.01 && up <= TAKE_UP * tall + 0.01 && -up <= REACH_UP * tall + 0.01;
}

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

/** The first of the spots that is `open` and has nothing `taken` within its `r`; then a taken one; null: none is open. */
export function freeSpot(spots: readonly Vec3[], taken: ReadonlyArray<{ p: Readonly<Vec3>; r: number }>, open: (p: Vec3) => boolean): Vec3 | null {
  const may = spots.filter(open);
  return may.find((p) => !taken.some((q) => Math.hypot(p[0] - q.p[0], p[2] - q.p[2]) < q.r && Math.abs(p[1] - q.p[1]) < 1)) ?? may[0] ?? null;
}
