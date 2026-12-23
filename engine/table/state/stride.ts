// How far each figurine went in the round of the table, as this page saw it: the ring of its speed reads it. Pure.
// The fight has no turns, so «this turn» is the round: a new round starts every figurine from
// nothing at the spot where it stands. A move counts its straight way along the floor from the spot it settled at before
// (a drag is measured the same way), so a figurine that goes and comes back has spent both ways. The page forgets it on
// a reload; the table decides nothing by it.

import type { Id, Vec3 } from '../../../shared/model.ts';
import { FT, formatDistance } from '../../../shared/units.ts';
import { t } from '../../../shared/i18n.ts';

export interface StrideLog {
  /** The figurine settled at `p` in `round`: adds the way from its last spot of the same round. */
  settle(id: Id, p: Readonly<Vec3>, round: number): void;
  /** Where it stands now, counting nothing (a snapshot, a reconnect, its first sight); what it spent stays. */
  place(id: Id, p: Readonly<Vec3>, round: number): void;
  /** Metres it went in `round`; 0 for another round than the one it was last seen in. */
  spent(id: Id, round: number): number;
  /** Its last settled spot, or null. */
  last(id: Id): Vec3 | null;
  forget(id: Id): void;
}

interface Entry { round: number; spent: number; at: Vec3 }

export function createStrideLog(): StrideLog {
  const entries = new Map<Id, Entry>();
  const put = (id: Id, p: Readonly<Vec3>, round: number, count: boolean): void => {
    const e = entries.get(id);
    const at: Vec3 = [p[0], p[1], p[2]];
    const way = e && count ? Math.hypot(p[0] - e.at[0], p[2] - e.at[2]) : 0;
    // a new round starts at the spot it stood on when the round began: the move that leaves it is the round's first
    if (!e || e.round !== round) entries.set(id, { round, spent: way, at });
    else {
      e.spent += way;
      e.at = at;
    }
  };
  return {
    settle: (id, p, round) => put(id, p, round, true),
    place: (id, p, round) => put(id, p, round, false),
    spent(id, round) {
      const e = entries.get(id);
      return e && e.round === round ? e.spent : 0;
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

/**
 * The ring of a figurine: its radius (what was left when the drag began, metres) and the read-out of a drag `draggedM`
 * metres long: what is left after it, or how far it goes over. Over is drawn amber and never stops the move.
 */
export function speedRing(speedFt: number, spentM: number, draggedM: number): { radius: number; over: boolean; text: string } {
  const radius = reachLeft(speedFt, spentM);
  const left = radius - draggedM;
  const over = left < -1e-6 || (radius === 0 && draggedM > 0);
  return { radius, over, text: over ? t`сверх скорости на ${formatDistance(-left)}` : t`осталось ${formatDistance(Math.max(0, left))}` };
}

/** The reach stops this far short of a wall, metres: the figurine's base does not go into it. */
export const WALL_GAP = 0.15;

/**
 * The reach `radius` metres round a figurine in `n` directions, from +X towards +Z, each cut at the first wall:
 * `wall(dx, dz, r)` gives the metres along the unit direction (dx, dz) to the first thing that stops a walk within `r`,
 * or anything over `r` (Infinity) when there is none. A straight line only: a way round a corner is not looked for.
 */
export function reachOutline(radius: number, n: number, wall: (dx: number, dz: number, r: number) => number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const dx = Math.cos(a), dz = Math.sin(a);
    const hit = wall(dx, dz, radius);
    out[i] = hit >= radius ? radius : Math.max(0, hit - WALL_GAP);
  }
  return out;
}
