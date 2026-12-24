// Sight in the dark, one rule for every kind of scene: in a dark place a character sees what lies within his own range
// and, farther, only what a lamp lights. The line to it must be clear in either case, and so must the line from the
// lamp: light does not pass through walls. Lines are the caller's (the fog of war of a 3D scene has its triangles,
// a flat map its walls), so a point is two or three numbers, metres. Pure.

import type { Character, Darkness, SceneTime } from './model.ts';
import { feetToMetres } from './units.ts';

/** How far one sees in a place just made dark, until the GM says otherwise: a torch and a little more. */
export const DARK_FEET = 30;

/** Something that burns: a torch, a lamp, the fireplace of a scene. */
export interface Lamp<P extends readonly number[] = readonly number[]> {
  id: string;
  /** Where its flame is. */
  at: P;
  /** How far it lights, metres. */
  r: number;
  /** The thing it burns on, which casts no shadow of its own flame. */
  of?: string;
}

/** Whether the darkness holds now. `chosen`: the time of day the GM set; `own`: the scene's own, which holds until he does. */
export function isDark(d: Darkness | undefined, chosen: SceneTime | undefined, own: SceneTime | undefined): boolean {
  if (d === undefined || d.when === 'never') return false;
  // at dusk one still sees: it is the light of the picture alone
  return d.when === 'always' || (chosen === undefined || chosen === 'scene' ? own : chosen) === 'night';
}

/**
 * How far a character sees by himself in a dark place where one sees `range` metres: by the night sight of his sheet when
 * that is farther, and as far as a lamp in his hand lights (`held`, metres).
 */
export const ownRange = (range: number, c: Pick<Character, 'nightSight'> | undefined, held = 0): number =>
  Math.max(range, feetToMetres(c?.nightSight ?? 0), held);

/** Whether the points lie at most `r` apart. */
export function within(a: readonly number[], b: readonly number[], r: number): boolean {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return sum <= r * r;
}

/** Whether some lamp lights the point: near enough, with a clear line from it. */
export function litBy<P extends readonly number[]>(p: P, lamps: readonly Lamp<P>[], clear: (lamp: Lamp<P>, p: P) => boolean): boolean {
  return lamps.some((l) => within(l.at, p, l.r) && clear(l, p));
}

/**
 * Whether an eye sees the point. `range`: how far it sees by itself, absent where it is not dark (then `lit` is never
 * asked). `lit` and `clear` are asked for the point alone, the line last.
 */
export function seesPoint<P extends readonly number[]>(eye: P, range: number | undefined, p: P, lit: () => boolean, clear: () => boolean): boolean {
  return (range === undefined || within(eye, p, range) || lit()) && clear();
}
