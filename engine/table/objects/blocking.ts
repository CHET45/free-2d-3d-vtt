// What stops a player's figurine on the page that moves it: the footprints of the objects players see, and the barrier
// of the token layer. The server refuses no move for this; the game master's page sets no barrier.

import type * as THREE from 'three';
import { baseRadius, defaultLook, lookHeight } from '../../../shared/figure.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { advance, BLOCK, gap, inside } from '../../../shared/objects/blockers.ts';
import { solidIn } from '../../../shared/objects/mech.ts';
import { chainOf } from '../../../shared/objects/carry.ts';
import type { CarryRead } from '../../../shared/objects/carry.ts';
import { motionRuns } from '../../../shared/objects/motion.ts';
import type { Blocker, Mover } from '../../../shared/objects/blockers.ts';
import type { ObjectView } from '../../../shared/view.ts';
import type { ScenePiece, ScenePieces } from '../../scene-pieces.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { tokenLayer } from '../tokens/attach.ts';
import type { TokenLayer } from '../tokens/attach.ts';
import { pageCarry } from './carrying.ts';
import { footprintOf, sideOf } from './footprints.ts';
import type { ObjectsLayer } from './types.ts';
import { t } from '../../../shared/i18n.ts';

export interface Blocking { list(): readonly Blocker[]; dispose(): void }

const solids = new WeakMap<object, () => readonly Blocker[]>();

/** What stops a figurine on this page now, the rule on or off, on the game master's page too; nothing before the objects are attached. */
export const solidsOf = (ctx: object): readonly Blocker[] => solids.get(ctx)?.() ?? [];

/** A pointed spot this close to the top of a walkable thing is that top. */
const GOAL_REACH = 0.05;
/** A side of a room without a name of its own. */
const WALL = t('Стена');

type Pieces = Pick<ScenePieces, 'list' | 'get' | 'rooms' | 'fits'>;

/** Whether what the page holds of `id` stops figurines: `view` its record, `piece` its build. */
function blocks(id: Id, view: ObjectView | undefined, piece: ScenePiece | undefined, pieces: Pieces): boolean {
  if (view && view.body.kind !== 'piece') {
    if (view.view === 'absent' || (view.view === 'gm' && view.hidden) || view.wreck !== null || solidIn(view) === false) return false;
    return view.solid || (view.body.kind === 'shape' && view.walk);
  }
  // a record that does not fit its piece in this build is not applied there, so the piece stands as built
  if (view && pieces.fits(id, view.body)) {
    if (view.view === 'absent' || (view.view === 'gm' && (view.hidden || view.gone)) || view.wreck !== null || solidIn(view) === false) return false;
    return view.solid || view.walk;
  }
  const def = piece?.def;
  return def ? def.solid || def.walk : true;
}

/**
 * What the page holds, split: `fixed`, the blockers of everything that stands still; `moving`, the views whose timed
 * move runs or waits for its moment, whose footprints are taken afresh at every question until `until`, the end of the
 * first of them to stop.
 */
interface Built { fixed: Blocker[]; moving: ObjectView[]; until: number }

/** The end of the first timed move that runs at `t` in the chain of carriers above a view; null when none runs. */
function rideEnd(v: ObjectView, t: number, carry: () => CarryRead): number | null {
  if (v.view === 'absent' || v.carrier === undefined) return null;
  const read = carry();
  let end: number | null = null;
  for (const x of chainOf(read, v.carrier)) {
    const m = x.kind === 'object' ? read.object(x.id)?.motion : undefined;
    if (m !== undefined && motionRuns(m, t)) end = Math.min(end ?? Infinity, m.t0 + m.dur);
  }
  return end;
}

/**
 * Every blocker of what the page holds; `now` is asked only when something has a timed move. A carried thing whose
 * carrier is on a timed move counts as moving, and stands where its carrier has it (`carry`).
 */
function build(views: readonly ObjectView[], pieces: Pieces, now: () => number, carry: () => CarryRead): Built {
  const fixed: Blocker[] = [];
  const moving: ObjectView[] = [];
  let until = Infinity;
  let t: number | null = null;
  const recorded = new Set<Id>();
  for (const v of views) {
    recorded.add(v.id);
    if (!blocks(v.id, v, pieces.get(v.id), pieces)) continue;
    const m = v.view === 'absent' ? undefined : v.motion;
    const ride = v.view !== 'absent' && v.carrier !== undefined ? rideEnd(v, (t ??= now()), carry) : null;
    if (m !== undefined && motionRuns(m, (t ??= now()))) {
      moving.push(v);
      until = Math.min(until, m.t0 + m.dur, ride ?? Infinity);
    } else if (ride !== null) {
      moving.push(v);
      until = Math.min(until, ride);
    } else {
      fixed.push(...footprintOf(v.id, v, pieces));
    }
  }
  for (const piece of pieces.list()) {
    if (recorded.has(piece.key) || !blocks(piece.key, undefined, piece, pieces)) continue;
    fixed.push(...footprintOf(piece.key, undefined, pieces));
  }
  return { fixed, moving, until };
}

const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

/**
 * Starts the rule on a player's page: a barrier on the token layer while «Преграды» is on. `list()` answers the page's
 * blockers under the rule: empty on the game master's page and while the switch is off.
 */
export function createBlocking(table: Table, _layer: ObjectsLayer): Blocking {
  const { ctx, store } = table;
  const tokens: TokenLayer | null = table.role === 'gm' ? null : tokenLayer(ctx);
  let cached: Built | null = null;
  /** The next question of the barrier starts a grab: the list is built afresh and the hint may be given again. */
  let fresh = true;
  let hinted = false;
  let set = false;
  let live = true;

  const on = (): boolean => store.env().block;
  let carryRead: CarryRead | null = null;
  // made when a carried thing first asks: what rides needs the frames of the build
  const carry = (): CarryRead => (carryRead ??= pageCarry(table).read);
  const clockNow = (): number => table.clock.now();
  /**
   * The blockers now: what stands still as built once, and an object on a timed move where the move has it at this
   * moment of the server clock, so its footprint and a walkable top are where it is drawn and never where it is going.
   */
  const current = (): Blocker[] => {
    cached ??= build(store.objects(), ctx.pieces, clockNow, carry);
    if (cached.moving.length === 0) return cached.fixed;
    const t = clockNow();
    if (t >= cached.until) {
      cached = build(store.objects(), ctx.pieces, clockNow, carry);
      if (cached.moving.length === 0) return cached.fixed;
    }
    const ridden = (v: ObjectView) => (v.view !== 'absent' && v.carrier !== undefined ? carry() : undefined);
    return [...cached.fixed, ...cached.moving.flatMap((v) => footprintOf(v.id, v, ctx.pieces, t, ridden(v)))];
  };

  const nameOf = (id: Id): string => {
    const view = store.object(id);
    if (view && view.view !== 'absent' && ((view.body.kind !== 'piece') || ctx.pieces.fits(id, view.body))) return view.name;
    const piece = ctx.pieces.get(id);
    if (piece?.kind === 'wall') return sideOf(ctx.pieces, id)?.name || piece.def?.name || WALL;
    return piece?.def?.name || WALL;
  };

  const say = (id: Id): void => {
    if (hinted) return;
    hinted = true;
    ctx.ui.flashHint(t`Мешает: ${nameOf(id)}`);
  };

  const mover = (id: Id): Mover => {
    const look = store.charOf(id)?.look ?? defaultLook();
    return { r: baseRadius(look), h: lookHeight(look) };
  };

  const barrier = (id: Id, from: THREE.Vector3, to: THREE.Vector3, how: 'drag' | 'carry'): THREE.Vector3 => {
    if (fresh) {
      fresh = false;
      hinted = false;
      cached = null;
    }
    const list = current();
    if (list.length === 0) return to;
    const m = mover(id);
    const start = vec(from);
    const goal = vec(to);
    // the thing a figurine is put onto does not stop the way to its own top
    const skip: Id[] = [];
    if (goal[1] - start[1] > BLOCK.STEP) {
      const top = list.find((b) => b.walk && gap(b, goal[0], goal[2]) <= 0 && Math.abs(goal[1] - b.y1) <= GOAL_REACH);
      if (top) skip.push(top.id);
    }
    const leg = advance(start, goal, m, list, { slide: how === 'drag', skip });
    if (leg.hit === null) {
      if (Math.abs(goal[1] - start[1]) <= BLOCK.STEP) return to;
      // a jump onto another level lands only where nothing new holds the figurine
      const held = new Set(inside(start, m, list));
      const there = inside(goal, m, list.filter((b) => !held.has(b.id) && !skip.includes(b.id)));
      if (there.length === 0) return to;
      say(there[0]);
      return from.clone();
    }
    say(leg.hit);
    // the way was judged at the height of `from`, so the spot is dropped from that level and never from the level of `to`
    const spot = to.clone().set(leg.p[0], start[1], leg.p[2]);
    return ctx.groundBelow(spot, undefined, { feet: true }) ?? spot;
  };

  const apply = (): void => {
    if (!tokens || !live) return;
    const want = on();
    if (want === set) return;
    set = want;
    tokens.setBarrier(want ? barrier : null);
  };

  const offs: Array<() => void> = [
    store.on(['objects', 'env'], (c) => {
      cached = null;
      if (c.topic === 'env') apply();
    }),
    // a grab ends with a final move or a release, both of which come back as `moves` once nothing is in hand
    store.on(['moves', 'tokens'], () => {
      if (tokens?.manager.inHand() == null) fresh = true;
    }),
    // a carry starts and ends as a tool mode
    ctx.input.onMode(() => {
      fresh = true;
    }),
  ];
  apply();
  solids.set(ctx, current);

  return {
    list: () => (table.role !== 'gm' && on() ? current() : []),
    dispose() {
      if (!live) return;
      for (const off of offs.splice(0)) off();
      solids.delete(ctx);
      if (set) tokens?.setBarrier(null);
      set = false;
      live = false;
    },
  };
}
