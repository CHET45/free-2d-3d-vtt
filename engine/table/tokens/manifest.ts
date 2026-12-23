// How a summoned figurine (Token.summon) comes into the world and goes back into its caller, as numbers of time alone
// (pure). It manifests from the server moment its mark names, so every page draws the same frame and a page that comes
// later sees it whole: a clot of the spirit's colour rises out of the floor, stretches up past its height and settles,
// its own look showing through as the colour fades; its base disc and plate come last. Taken off the scene, it is drawn
// pulled into the chest of the figurine that called it, shrinking and fading in that colour (on the page's own clock:
// the token is gone). The manager poses the figurine by these numbers (manager.ts).

/** The length of the manifestation, ms on the server clock. */
export const MANIFEST_MS = 1400;
/** The length of the return into the caller, ms on the page's clock. */
export const RETURN_MS = 1000;

/** One frame of a summoned figurine: what the manager writes into its pose. */
export interface SpiritFrame {
  opacity: number;
  /** Scale across (x, z) and up (y). */
  across: number;
  up: number;
  /** The body's offset along the figurine's up, in heights of the figurine (negative: below its feet). */
  rise: number;
  /** How far the body has gone from its own chest to the caller's, 0..1. */
  pull: number;
  /** How much the figure is mixed towards the spirit's colour, 0..1. */
  tint: number;
  /** The base disc and the plate are shown. */
  chrome: boolean;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** 0 below `a`, 1 above `b`, smooth between. */
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Up past 1 and back to exactly 1 (ease-out-back). */
const overshoot = (t: number): number => {
  const c1 = 1.6;
  const u = clamp01(t) - 1;
  return 1 + (c1 + 1) * u * u * u + c1 * u * u;
};

/** Whether a figurine with this mark is manifesting at `now`, or waits for its moment. */
export function manifestRuns(summon: { since: number } | undefined, now: number): boolean {
  return summon !== undefined && now < summon.since + MANIFEST_MS;
}

/** The manifestation at `now` of a mark from `since`: nothing before it, the figurine whole once it is over. */
export function manifestAt(since: number, now: number): SpiritFrame {
  const t = (now - since) / MANIFEST_MS;
  if (t <= 0) return { opacity: 0, across: 0.4, up: 0.1, rise: -0.4, pull: 0, tint: 1, chrome: false };
  if (t >= 1) return { opacity: 1, across: 1, up: 1, rise: 0, pull: 0, tint: 0, chrome: true };
  // a clot first, wide and low; it climbs out of the floor, shoots up past its height and settles with a waver
  const grow = overshoot(t / 0.7);
  const waver = 0.07 * Math.sin(t * Math.PI * 4) * (1 - t);
  return {
    opacity: smooth(0, 0.45, t),
    across: 0.4 + 0.6 * clamp01(grow) + waver,
    up: Math.max(0.1, 0.1 + 0.9 * grow - waver),
    rise: -0.4 * (1 - smooth(0, 0.55, t)),
    pull: 0,
    tint: 1 - smooth(0.3, 1, t),
    chrome: t > 0.6,
  };
}

/**
 * The return at `k` (0..1 of RETURN_MS). With a caller on the page the body goes into its chest; without one it rises
 * where it stood. Either way it narrows, flares into the spirit's colour at once and fades out by the end.
 */
export function returnAt(k: number, toCaller: boolean): SpiritFrame {
  const t = clamp01(k);
  return {
    opacity: 1 - smooth(0.45, 1, t),
    across: Math.max(0.02, 1 - 0.85 * t ** 1.5),
    up: Math.max(0.02, toCaller ? 1 - 0.55 * t * t : 1 + 0.3 * t - 0.9 * t * t),
    rise: toCaller ? 0 : 0.6 * t * t,
    pull: toCaller ? t * t * t : 0,
    tint: Math.min(1, t / 0.2) * 0.95,
    chrome: false,
  };
}
