// How a thing «Созидание» made comes into the world and leaves it, as numbers of time alone (pure): it grows from the
// middle of its base with a slight overshoot, lit by a glow of cursed energy that fades, from the server moment the
// record names (`since`), so every page draws the same frame and a page that comes later sees it whole; dismissed, it
// shrinks into a flash. The object layer draws it (layer.ts).

/** The length of the growth, ms. */
export const APPEAR_MS = 800;
/** The length of the dissolve of a dismissed thing, ms (on the page's own clock: the record is gone). */
export const VANISH_MS = 450;
/** The colour of the glow: the green of the ability's icon. */
export const GLOW_COLOR = 0x4fd18b;
/** The scale drawn for "nothing yet", so a matrix never collapses. */
const MIN_SCALE = 0.001;
/** How far the growth overshoots before it settles (the c1 of an ease-out-back). */
const OVERSHOOT = 1.4;

/** Whether a record with `made` is growing at `now`, or waits for its moment. */
export function appearRuns(o: { made?: unknown; since: number }, now: number): boolean {
  return o.made !== undefined && now < o.since + APPEAR_MS;
}

/** 0 at `since` (and before), 1 once the growth is over. */
export function appearT(since: number, now: number): number {
  return Math.min(1, Math.max(0, (now - since) / APPEAR_MS));
}

/** The scale of the growth at `t`: from nothing up past 1 and back to exactly 1 (ease-out-back). */
export function growth(t: number): number {
  if (t <= 0) return MIN_SCALE;
  if (t >= 1) return 1;
  const c3 = OVERSHOOT + 1;
  const u = t - 1;
  return Math.max(MIN_SCALE, 1 + c3 * u * u * u + OVERSHOOT * u * u);
}

/** The glow over the thing at `t` of the growth: bright at once, gone by the end. */
export function glowOf(t: number): number {
  if (t <= 0 || t >= 1) return 0;
  const rise = Math.min(1, t / 0.15);
  return 0.85 * rise * (1 - t) * (1 - t);
}

/** The scale and the glow of a dissolve at `t` (0..1): it flares, then shrinks to nothing. */
export function vanishOf(t: number): { scale: number; glow: number } {
  const k = Math.min(1, Math.max(0, t));
  const scale = k < 0.2 ? 1 + 0.06 * (k / 0.2) : Math.max(MIN_SCALE, 1.06 * (1 - (k - 0.2) / 0.8) ** 2);
  return { scale, glow: 0.9 * Math.min(1, k / 0.2) * (1 - k) };
}

/** The glow over a thing taken out of a stash while it grows: the pale of rice paper, not the green of «Созидание». */
export const STASH_GLOW_COLOR = 0xe6dccb;
/** The length of a thing's way back into a stash, ms: the painting opens, takes it, closes. */
export const STASH_VANISH_MS = 1000;

/**
 * A thing put back into a stash at `t` (0..1): how open the small painting at it is, and the thing's scale. The painting
 * opens over the first quarter, the thing shrinks into it until 0.75, the painting closes over the last fifth.
 */
export function stashVanishOf(t: number): { open: number; scale: number } {
  const k = Math.min(1, Math.max(0, t));
  const ease = (u: number) => u * u * (3 - 2 * u);
  const open = Math.min(ease(Math.min(1, k / 0.25)), ease(Math.min(1, (1 - k) / 0.2)));
  const into = Math.min(1, Math.max(0, (k - 0.25) / 0.5));
  return { open, scale: Math.max(MIN_SCALE, (1 - into) ** 2) };
}

/** The glow of a thing that grows: pale as paper out of a stash, the green of «Созидание» otherwise. */
export function glowColorOf(v: { traits?: { 'jjk.made'?: { item?: string } } }): number {
  return v.traits?.['jjk.made']?.item !== undefined ? STASH_GLOW_COLOR : GLOW_COLOR;
}

/** How a thing that left the table goes on this page: null at once; else whether it shrinks into a stash's painting. */
export function leavesAs(v: { traits?: { 'jjk.made'?: { item?: string } } }): { stashed: boolean } | null {
  const m = v.traits?.['jjk.made'];
  return m === undefined ? null : { stashed: m.item !== undefined };
}
