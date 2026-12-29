// Casts that are still playing, so that a screen that joins in the middle of one starts it part-way.

import type { Id } from '../shared/model.ts';
import type { CastEvent, CastSave } from '../shared/protocol.ts';
import { isTv } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';

/**
 * `players`: the copy without the GM part for every player and watcher; null when no such copy goes (R4: only GM sockets
 * were told, or the cast touches the GM's fog drawn by hand). `own`: a cast that touches that fog (its caster, a target,
 * its aimed point or where it moves the caster closed) goes whole, without the GM part, to the owners of the figurines it
 * involves alone, each his own copy by his name key (what that player sees of its figurines). `tv`: with `own`, the copy
 * of the screen for a television, once any player gets one. `alone`: the ability takes nobody (ops.ts). `deals`:
 * whether it hurts or heals, when that is known (cast-deals.ts). `also`: who stands
 * in its area out of the sight of the player who cast it, for the GM's journal alone: no page of a player and no effect
 * learns of them. `self`: its caster stands in its area too, for the same journal. `onSelf`: it is on its caster alone. `save`: what the ability asked of its targets when it was cast, for the same journal. `until`: server
 * clock, ms.
 */
export interface LiveCast { gm: CastEvent; players: CastEvent | null; own?: Record<string, CastEvent>; tv?: CastEvent; alone?: true; deals?: 'dmg' | 'heal'; also?: Id[]; self?: true; onSelf?: true; save?: CastSave; until: number }

/**
 * Of a cast to everybody: whom the players' own copies show as targets, though a viewer without a character does not see
 * them (`gm.hidden`: with walls that is everyone), and whether no player got a copy at all.
 */
export function castReach(c: Pick<LiveCast, 'gm' | 'players' | 'own'>): { shown: Set<Id>; missed: boolean } {
  const copies = Object.values(c.own ?? {});
  return {
    shown: new Set(copies.flatMap((own) => own.targets.map((t) => t.token))),
    missed: c.gm.gm?.audience !== 'gm' && c.players === null && copies.length === 0,
  };
}

/**
 * The version of a cast this actor gets, or null: the GM the whole, a player the players' copy or his own. One rule for
 * the live cast, cast:stop, a late joiner's list and the journal's line of it.
 */
export function castFor<T>(c: { gm: T; players: T | null; own?: Record<string, T>; tv?: T }, a: Actor): T | null {
  if (a.role === 'gm') return c.gm;
  if (c.own !== undefined) return a.role === 'player' ? (Object.hasOwn(c.own, a.key) ? c.own[a.key] : null) : isTv(a) ? c.tv ?? null : null;
  return c.players;
}

export interface LiveCasts {
  /** The caller checks `running` first: a cast beyond LIMITS.liveCasts is refused, never made room for. */
  add(c: LiveCast): void;
  /** How many are still playing at `now`. */
  running(now: number): number;
  /** Still running at `now`, in the version this actor may see. */
  list(a: Actor, now: number): CastEvent[];
  /** Forget one or all; returns what was removed. */
  stop(id: Id | null): LiveCast[];
}

export function createLiveCasts(): LiveCasts {
  let casts: LiveCast[] = [];
  const prune = (now: number) => {
    casts = casts.filter((c) => c.until > now);
  };
  return {
    add(c) {
      casts.push(c);
    },
    running(now) {
      prune(now);
      return casts.length;
    },
    list(a, now) {
      prune(now);
      const out: CastEvent[] = [];
      for (const c of casts) {
        const ev = castFor(c, a);
        if (ev) out.push(ev);
      }
      return out;
    },
    stop(id) {
      const gone = id === null ? casts : casts.filter((c) => c.gm.id === id);
      casts = id === null ? [] : casts.filter((c) => c.gm.id !== id);
      return gone;
    },
  };
}
