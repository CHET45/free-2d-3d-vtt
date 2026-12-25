// Where a figurine can have walked under the fog of war of a 3D scene, by the sight geometry: the eyes of a move along
// its way (what it saw going there), and whether it can have gone there at all (a hand can lead it through a wall).
// Pure: no world, no state.

import type { Vec3 } from '../shared/model.ts';
import { EYE_HEIGHT } from '../shared/sight/points.ts';
import type { SightCore } from '../shared/sight/sight.ts';

type Walk = Pick<SightCore, 'stand' | 'clear'>;

/** Metres between two samples of a swept move, and the most samples of one move. */
export const SWEEP = { step: 1, max: 16 } as const;
/** The most eyes of one drag: each is weighed against every figurine and thing on this thread. */
export const TRAIL_EYES = 24;

/** A spot between the ends of a way lies on a line drawn through the air: when that is inside a step, so high up is its top looked for, metres. */
const RISE = 0.4;
/** With less room than this over the feet nobody stands there, metres. */
const CROUCH = 0.8;
/** What blocks a line this high over the feet and has something over it lower than the room beside is a window, not a doorway or a table, metres. */
const KNEE = 0.5;
/** An opening whose top is no lower than this over the feet is no window, metres; and how much lower than the room beside it must be. */
const TALL = 3.2;
const LOWER = 0.1;

interface Spot { feet: Vec3; eye: Vec3 }

const over = (p: Vec3, by: number, up: Vec3 = [0, 1, 0]): Vec3 => [p[0] + up[0] * by, p[1] + up[1] * by, p[2] + up[2] * by];

/**
 * Where a character stands on the way at `feet`: there, or on the doorstep or the tread the line runs through; null inside
 * a solid. Only a solid, or no room to stand (the line runs just under a landing), raises the spot: over what merely
 * stands in the way it would hang in the air and look across. With `from`: null as well when one cannot come there from it.
 */
function footing(core: Walk, feet: Vec3, up?: Vec3, from?: Spot): Spot | null {
  for (let rise = 0; rise < RISE + 1e-9; rise += 0.1) {
    const at = over(feet, rise, up);
    const { eye } = core.stand(at, { up });
    if (eye === null) continue;
    const spot = { feet: at, eye };
    if (from === undefined || open(core, from, spot, up)) return spot;
    if (Math.hypot(eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]) >= CROUCH) return null;
  }
  return null;
}

/** Whether nothing stands between two spots a step apart: a wall does, and so does a window, sill below and lintel above. */
function open(core: Walk, a: Spot, b: Spot, up?: Vec3): boolean {
  if (!core.clear(a.eye, b.eye)) return false;
  const [p, q] = [over(a.feet, KNEE, up), over(b.feet, KNEE, up)];
  if (core.clear(p, q)) return true;
  // the middle of what stands there, along the way
  const mid = (reach(core, p, q) + 1 - reach(core, q, p)) / 2;
  // how much room there is over the eyes of the first spot, over the sill or the table, and over the second spot
  const room = [0, mid, 1].map((k) => {
    const eye = between(a.eye, b.eye, k), want = TALL - EYE_HEIGHT;
    const top = core.stand(eye, { up, eyeHeight: want }).eye;
    return top === null ? 0 : Math.hypot(top[0] - eye[0], top[1] - eye[1], top[2] - eye[2]);
  });
  return room[1] > Math.min(room[0], room[2]) - LOWER;
}

const between = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** The part of the way from `a` to `b` that is free before the first thing on it, to a couple of centimetres. */
function reach(core: Walk, a: Vec3, b: Vec3): number {
  let free = 0, shut = 1;
  for (let i = 0; i < 6; i++) {
    const k = (free + shut) / 2;
    if (core.clear(a, between(a, b, k))) free = k;
    else shut = k;
  }
  return free;
}

/**
 * Owner question 2, default: a figurine moved from A to B in one move sees what it would see along the way, but not
 * through walls: the samples every metre from A to B, ends excluded, at most 16 of them; if the way is blocked anywhere
 * (`open`: the drag crossed a wall or a window), or a spot of it is inside a solid, only B counts.
 * A closed door the player never saw closed is not decided here.
 */
export function sweep(core: Walk, from: Vec3, to: Vec3, up?: Vec3): Vec3[] {
  return leg(core, from, to, up) ?? [];
}

/** `sweep`, with null for a way the character cannot have walked: past a wall, or from or through a solid. */
function leg(core: Walk, from: Vec3, to: Vec3, up?: Vec3): Vec3[] | null {
  const d = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const n = Math.min(SWEEP.max + 1, Math.ceil(d / SWEEP.step));
  const eyes: Vec3[] = [];
  const start = core.stand(from, { up }).eye;
  if (start === null) return null;
  let prev: Spot = { feet: from, eye: start };
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    const feet: Vec3 = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k];
    const end = i === n ? core.stand(to, { up }).eye : null;
    const spot = i < n ? footing(core, feet, up, prev) : end && { feet: to, eye: end };
    if (spot === null || (i === n && !open(core, prev, spot, up))) return null;
    if (i < n) eyes.push(spot.eye);
    prev = spot;
  }
  return eyes;
}

/**
 * The same for a figurine a hand led along `trail`, round the corners a straight line would cross. A spot the
 * character could not have walked to from the last one it stood at is left out (the hand passed over a room it did not
 * enter), and the way goes on from there. At most TRAIL_EYES of the eyes, evenly.
 */
export function sweepTrail(core: Walk, from: Vec3, trail: readonly Vec3[], to: Vec3, up?: Vec3): Vec3[] {
  const eyes: Vec3[] = [];
  let at = from;
  for (const [i, p] of [...trail, to].entries()) {
    const way = leg(core, at, p, up);
    if (way === null) continue;
    eyes.push(...way);
    const eye = i < trail.length ? core.stand(p, { up }).eye : null;
    if (eye !== null) eyes.push(eye);
    at = p;
  }
  if (eyes.length <= TRAIL_EYES) return eyes;
  return Array.from({ length: TRAIL_EYES }, (_, i) => eyes[Math.floor(((i + 0.5) * eyes.length) / TRAIL_EYES)]);
}

/** How much longer than the straight line a way round may be, and the most spots a search for one looks at. */
export const DETOUR = { slack: 3, step: 0.5, spots: 1500 } as const;

/**
 * Whether the character can have come from `from` to `to` as the hand led it: straight from spot to spot, or round what
 * stands between by a way at most `DETOUR.slack` metres longer (a pillar, a cupboard, a wall with an open door beside).
 * A hand passes over what the character goes round, so a spot out of its reach is left out. From inside a solid nothing
 * can be told: true. Into a solid nobody walks: false.
 */
export function walked(core: Walk, from: Vec3, trail: readonly Vec3[], to: Vec3, up?: Vec3): boolean {
  if (core.stand(from, { up }).eye === null) return true;
  let at = from;
  const budget = { left: DETOUR.spots };
  for (const p of trail) if (leg(core, at, p, up) !== null || round(core, at, p, budget, up)) at = p;
  return leg(core, at, to, up) !== null || round(core, at, to, { left: DETOUR.spots }, up);
}

/** Whether a way round leads from one spot to the other: a flood over a grid of spots, those that lie too far left out. */
function round(core: Walk, from: Vec3, to: Vec3, budget: { left: number }, up?: Vec3): boolean {
  const dx = to[0] - from[0], dz = to[2] - from[2];
  const flat = Math.hypot(dx, dz);
  const most = flat + DETOUR.slack;
  // a long way takes longer steps, so that the spots do not run out before it is looked through
  const step = Math.max(DETOUR.step, flat / 24);
  const start = core.stand(from, { up }).eye, goal = core.stand(to, { up }).eye;
  if (start === null || goal === null) return false;
  const seen = new Set<string>(['0:0']);
  const end: Spot = { feet: to, eye: goal };
  let ring: Array<Spot & { i: number; j: number; gone: number }> = [{ i: 0, j: 0, feet: from, eye: start, gone: 0 }];
  while (ring.length > 0) {
    const next: typeof ring = [];
    for (const s of ring) {
      const left = Math.hypot(goal[0] - s.eye[0], goal[2] - s.eye[2]);
      if (left <= step * 2 && open(core, s, end, up)) return true;
      for (const [a, b] of AROUND) {
        const i = s.i + a, j = s.j + b, key = `${i}:${j}`;
        const gone = s.gone + Math.hypot(a, b) * step;
        const x = from[0] + i * step, z = from[2] + j * step;
        if (seen.has(key) || gone + Math.hypot(to[0] - x, to[2] - z) > most) continue;
        if (budget.left-- <= 0) return false;
        // the height goes with the part of the way done
        const k = flat < 1e-6 ? 1 : Math.min(1, Math.max(0, ((x - from[0]) * dx + (z - from[2]) * dz) / (flat * flat)));
        const spot = footing(core, [x, from[1] + (to[1] - from[1]) * k, z], up);
        if (spot === null || !open(core, s, spot, up)) continue;
        seen.add(key);
        next.push({ i, j, ...spot, gone });
      }
    }
    ring = next;
  }
  return false;
}
/** Straight steps first: the way found is then near its shortest. */
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
