// How a step along a diagonal of the cells counts, one rule of the campaign for all that measures a move on a flat map:
// the ruler, the read-out of a drag and the ring of speed. `straight`: as a string between the two spots; `one`: a cell
// like any other; `alternate`: one and two in turn (5-10-5 feet). A scene of code has no cells and is always `straight`.
// Pure.

import { locale } from './i18n.ts';

export const DIAGONALS = ['straight', 'one', 'alternate'] as const;
export type Diagonal = typeof DIAGONALS[number];

/** `step`: the side of a cell, metres; 0 where there are none. */
export interface Measure { rule: Diagonal; step: number }
export const STRAIGHT: Measure = { rule: 'straight', step: 0 };

/** A way of one or several legs, metres: their lines, their longer sides and their shorter ones. The rules add up over legs, not their results. */
export interface Way { line: number; long: number; short: number }
export const NO_WAY: Way = { line: 0, long: 0, short: 0 };

export function wayOf(dx: number, dz: number): Way {
  const [x, z] = [Math.abs(dx), Math.abs(dz)];
  return { line: Math.hypot(x, z), long: Math.max(x, z), short: Math.min(x, z) };
}
export const addWay = (a: Way, b: Way): Way => ({ line: a.line + b.line, long: a.long + b.long, short: a.short + b.short });
/** The way over the spots in their order. */
export const wayOver = (points: ReadonlyArray<readonly [number, number]>): Way =>
  points.slice(1).reduce((w, p, i) => addWay(w, wayOf(p[0] - points[i][0], p[1] - points[i][1])), NO_WAY);

const ruleOf = (m: Measure): Diagonal => (m.step > 0 ? m.rule : 'straight');
/** The metres over the longer side: a cell more for every second diagonal step. */
const extra = (short: number, step: number): number => step * Math.floor(short / step / 2 + 1e-6);

/** How long a way counts by the rule, metres. */
export function wayMetres(w: Way, m: Measure): number {
  switch (ruleOf(m)) {
    case 'one': return w.long;
    case 'alternate': return w.long + extra(w.short, m.step);
    default: return w.line;
  }
}

/**
 * A way over the map and the difference of height between its ends (a figurine flying, on a balcony), metres, as one
 * length: the rise is the other side of one more diagonal, counted by the same rule. `straight`: the line through the
 * air; `one`: the longer of the two; `alternate`: the longer and a cell more for every second step of the shorter. The
 * ruler and the range of an ability (shared/fx/geometry.ts `reachFt`, always `straight`) both count height by it.
 */
export function withRise(flat: number, rise: number, m: Measure): number {
  const up = Math.abs(rise);
  if (up === 0) return flat;
  switch (ruleOf(m)) {
    case 'one': return Math.max(flat, up);
    case 'alternate': return Math.max(flat, up) + extra(Math.min(flat, up), m.step);
    default: return Math.hypot(flat, up);
  }
}

/** Metres in cells as they are read: a tenth at most, «8,5». */
export const cellsText = (metres: number, step: number): string => (Math.round((metres / step) * 10) / 10).toLocaleString(locale());

/**
 * How far along the unit direction (dx, dz) `left` metres still take one who has gone `spent`: the ring of speed. By the
 * rule `alternate` the edge runs between the cells he gets to and those he does not, without the steps of the count.
 */
export function reachAlong(left: number, spent: Way, m: Measure, dx: number, dz: number): number {
  const { long, short } = wayOf(dx, dz);
  switch (ruleOf(m)) {
    case 'one': return left / long;
    case 'alternate': {
      const plain = left / long;
      // half a cell in hand: the first of the two diagonal steps costs one
      const slack = m.step / 2 + extra(spent.short, m.step) - spent.short / 2;
      return (plain * short) / 2 <= slack ? plain : (left + slack) / (long + short / 2);
    }
    default: return left;
  }
}
