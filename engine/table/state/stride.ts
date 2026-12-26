// How far each figurine went in the round of the table, as this page saw it: the ring of its speed reads it. Pure.
// The fight has no turns, so «this turn» is the round: a new round starts every figurine from
// nothing at the spot where it stands. In peace nothing is spent: a party that walks through a house is not «over its
// speed», and begins the fight with all of it. A move counts its straight way along the floor from the spot it settled at before
// (a drag is measured the same way), so a figurine that goes and comes back has spent both ways. How long a way is says the
// campaign's rule of diagonals (shared/diagonal.ts). The page forgets it on
// a reload; the table decides nothing by it.

import { addWay, NO_WAY, reachAlong, STRAIGHT, wayMetres, wayOf } from '../../../shared/diagonal.ts';
import type { Measure, Way } from '../../../shared/diagonal.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { FT, formatFeet, shownFeet, type Mark } from '../../../shared/units.ts';
import { t } from '../../../shared/i18n.ts';

/**
 * The round whose steps are counted; null in peace: after the end of a fight, and in the first round until somebody's
 * turn begins. A table that keeps rounds without an order of turns counts from its second round on.
 */
export function strideRound(turn: { round: number; over?: true; queue?: { at: Id | null } } | null | undefined): number | null {
  if (!turn || turn.over === true || (turn.round === 1 && (turn.queue?.at ?? null) === null)) return null;
  return turn.round;
}

export interface StrideLog {
  /** The figurine settled at `p` in `round`: adds the way from its last spot of the same round; in none (null) it spends nothing. */
  settle(id: Id, p: Readonly<Vec3>, round: number | null): void;
  /** Where it stands now, counting nothing (a snapshot, a reconnect, its first sight); what it spent stays. */
  place(id: Id, p: Readonly<Vec3>, round: number | null): void;
  /** The way it went in `round`; none for another round than the one it was last seen in. */
  spent(id: Id, round: number | null): Way;
  /** Its last settled spot, or null. */
  last(id: Id): Vec3 | null;
  forget(id: Id): void;
}

interface Entry { round: number | null; spent: Way; at: Vec3 }

export function createStrideLog(): StrideLog {
  const entries = new Map<Id, Entry>();
  const put = (id: Id, p: Readonly<Vec3>, round: number | null, count: boolean): void => {
    const e = entries.get(id);
    const at: Vec3 = [p[0], p[1], p[2]];
    const way = e && count && round !== null ? wayOf(p[0] - e.at[0], p[2] - e.at[2]) : NO_WAY;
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

/** Metres of a drag and what was left before it (formatDistance). */
export interface RingWay { m: number; mark: Mark }

export interface SpeedRing {
  /** Metres left when the drag began. */
  left: number;
  over: boolean;
  /** What is left after the drag, or how far it goes over. */
  text: string;
  /** The way of the drag as the speed counts it, for the length read beside `text`: the two never argue. */
  way: RingWay;
  /** Metres to the edge along a unit direction (dx, dz): round by the straight line, square or cut off by the other rules. */
  reach(dx: number, dz: number): number;
}

/** The ring of a figurine that went `spent` in this round and is `dragged` on. Over is drawn amber and never stops the move. */
export function speedRing(speedFt: number, spent: Way, dragged: Way, m: Measure = STRAIGHT): SpeedRing {
  const left = reachLeft(speedFt, wayMetres(spent, m));
  // the ways are added before they are counted: every second diagonal step is counted over the whole round
  const gone = wayMetres(addWay(spent, dragged), m), before = wayMetres(spent, m);
  const after = left - (gone - before);
  const over = after < -1e-6 || (left === 0 && dragged.line > 0);
  // as it is read: 30 feet of the sheet less 5 gone before leave 25, and the drag takes its own feet from those
  const speed = Math.max(0, speedFt), rest = left > 0 ? speed - shownFeet(before, [speed, true]) : 0;
  const way: RingWay = { m: gone - before, mark: [rest, !over] };
  const ft = shownFeet(way.m, way.mark);
  return {
    left, over, way,
    text: over ? t`сверх скорости на ${formatFeet(ft - rest)}` : t`осталось ${formatFeet(rest - ft)}`,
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
