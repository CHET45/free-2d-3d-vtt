// How far each figurine went in the round of the table, as this page saw it: the ring of its speed reads it. Pure.
// The fight has no turns, so «this turn» is the round: a new round starts every figurine from
// nothing at the spot where it stands. A move counts its straight way along the floor from the spot it settled at before
// (a drag is measured the same way), so a figurine that goes and comes back has spent both ways. How long a way is says the
// campaign's rule of diagonals (shared/diagonal.ts). The page forgets it on
// a reload; the table decides nothing by it.

import { addWay, NO_WAY, reachAlong, STRAIGHT, wayMetres, wayOf } from '../../../shared/diagonal.ts';
import type { Measure, Way } from '../../../shared/diagonal.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { FT, formatDistance } from '../../../shared/units.ts';
import { t } from '../../../shared/i18n.ts';

export interface StrideLog {
  /** The figurine settled at `p` in `round`: adds the way from its last spot of the same round. */
  settle(id: Id, p: Readonly<Vec3>, round: number): void;
  /** Where it stands now, counting nothing (a snapshot, a reconnect, its first sight); what it spent stays. */
  place(id: Id, p: Readonly<Vec3>, round: number): void;
  /** The way it went in `round`; none for another round than the one it was last seen in. */
  spent(id: Id, round: number): Way;
  /** Its last settled spot, or null. */
  last(id: Id): Vec3 | null;
  forget(id: Id): void;
}

interface Entry { round: number; spent: Way; at: Vec3 }

export function createStrideLog(): StrideLog {
  const entries = new Map<Id, Entry>();
  const put = (id: Id, p: Readonly<Vec3>, round: number, count: boolean): void => {
    const e = entries.get(id);
    const at: Vec3 = [p[0], p[1], p[2]];
    const way = e && count ? wayOf(p[0] - e.at[0], p[2] - e.at[2]) : NO_WAY;
    // a new round starts at the spot it stood on when the round began: the move that leaves it is the round's first
    if (!e || e.round !== round) entries.set(id, { round, spent: way, at });
    else {
      e.spent = addWay(e.spent, way);
      e.at = at;
    }
  };
  return {
    settle: (id, p, round) => put(id, p, round, true),
    place: (id, p, round) => put(id, p, round, false),
    spent(id, round) {
      const e = entries.get(id);
      return e && e.round === round ? e.spent : NO_WAY;
    },
    last(id) {
      const e = entries.get(id);
      return e ? [e.at[0], e.at[1], e.at[2]] : null;
    },
    forget: (id) => void entries.delete(id),
  };
}

/** Metres of `speedFt` left after `spentM` metres; never below zero. */
export function reachLeft(speedFt: number, spentM: number): number {
  return Math.max(0, Math.max(0, speedFt) * FT - spentM);
}

export interface SpeedRing {
  /** Metres left when the drag began. */
  left: number;
  over: boolean;
  /** What is left after the drag, or how far it goes over. */
  text: string;
  /** Metres to the edge along a unit direction (dx, dz): round by the straight line, square or cut off by the other rules. */
  reach(dx: number, dz: number): number;
}

/** The ring of a figurine that went `spent` in this round and is `dragged` on. Over is drawn amber and never stops the move. */
export function speedRing(speedFt: number, spent: Way, dragged: Way, m: Measure = STRAIGHT): SpeedRing {
  const left = reachLeft(speedFt, wayMetres(spent, m));
  // the ways are added before they are counted: every second diagonal step is counted over the whole round
  const after = left - (wayMetres(addWay(spent, dragged), m) - wayMetres(spent, m));
  const over = after < -1e-6 || (left === 0 && dragged.line > 0);
  return {
    left, over,
    text: over ? t`сверх скорости на ${formatDistance(-after)}` : t`осталось ${formatDistance(Math.max(0, after))}`,
    reach: (dx, dz) => reachAlong(left, spent, m, dx, dz),
  };
}

/** The reach stops this far short of a wall, metres: the figurine's base does not go into it. */
export const WALL_GAP = 0.15;

/**
 * The reach round a figurine in `n` directions, from +X towards +Z, `reach` metres in each, cut at the first wall:
 * `wall(dx, dz, r)` gives the metres along the unit direction (dx, dz) to the first thing that stops a walk within `r`,
 * or anything over `r` (Infinity) when there is none. A straight line only: a way round a corner is not looked for.
 */
export function reachOutline(reach: SpeedRing['reach'], n: number, wall: (dx: number, dz: number, r: number) => number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const dx = Math.cos(a), dz = Math.sin(a);
    const radius = reach(dx, dz);
    const hit = wall(dx, dz, radius);
    out[i] = hit >= radius ? radius : Math.max(0, hit - WALL_GAP);
  }
  return out;
}
