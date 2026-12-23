// What the game master is told about players' figurines and the objects: one stands on a hidden thing, steps on an armed
// trap, or got past a visible one. Made on the GM page from what it holds; nothing is sent to anybody and nothing is moved back.

import { baseRadius, lookHeight } from '../../../shared/figure.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { BLOCK, advance, gap, inside } from '../../../shared/objects/blockers.ts';
import type { Blocker, Mover } from '../../../shared/objects/blockers.ts';
import { inZone } from '../../../shared/objects/zones.ts';
import type { CastEvent, TokenMove } from '../../../shared/protocol.ts';
import type { ObjectView } from '../../../shared/view.ts';
import { footprintOf } from '../../table/objects/footprints.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import type { Change } from '../../table/state/mirror.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { t } from '../../../shared/i18n.ts';

/** Closer than this, two places are one: a leg that short crosses nothing. */
const SAME = 0.001;

/** The server rounds a place to millimetres, so feet set on a top may end this little above it. */
const TOP_REACH = 0.05;

const same = (a: Vec3, b: Vec3): boolean => Math.abs(a[0] - b[0]) < SAME && Math.abs(a[1] - b[1]) < SAME && Math.abs(a[2] - b[2]) < SAME;

/**
 * The player's barrier stops a figurine with its rim at a footprint, and the server then rounds the place to
 * millimetres, which may carry the rim a hair inside. A rim that far in is the barrier's own stop, not a way through.
 */
const loose = (m: Mover): Mover => ({ r: Math.max(0, m.r - BLOCK.SKIN), h: m.h });

/**
 * Whether the base of a figurine at `p` overlaps a footprint taken as solid. The barrier's height rule is not used:
 * it lets a figurine step over a low thing and stand on a top, and a flat trap or a hidden table is exactly that.
 */
const onFoot = (b: Blocker, p: Vec3, m: Mover): boolean =>
  gap(b, p[0], p[2]) < m.r && p[1] <= b.y1 + TOP_REACH && b.y0 < p[1] + Math.min(m.h, BLOCK.PASS);

/**
 * Whether a record is something a player's page blocks with: a shape or a zone that is solid, not hidden and not
 * destroyed; a thing or a side of a room unless it is not solid, hidden, gone or destroyed; never a floor.
 */
function blocksPlayers(o: ObjectView, piece: 'thing' | 'wall' | 'floor' | null): boolean {
  if (o.view !== 'gm' || !o.solid || o.hidden || o.gone || o.wreck !== null) return false;
  if (o.body.kind === 'piece') return piece === 'thing' || piece === 'wall';
  return true;
}

/**
 * Watches the final places of figurines whose character has an owner. A step into the footprint of a hidden object,
 * taken as if it were solid, is told once per figurine and object until the figurine has left it; while «Преграды» is
 * on, a final place inside a visible solid blocker that did not hold the old place, or a straight leg that the visible
 * solid blockers cut short, is told once per move.
 */
export function startNotices(table: Table, layer: ObjectsLayer): { dispose(): void } {
  const { ctx, store } = table;
  let dead = false;
  /** The place this watch last knew for each figurine: where the next final leg starts. */
  const places = new Map<Id, Vec3>();
  /** Per figurine, the hidden objects it was last told to stand on. */
  const standing = new Map<Id, Set<Id>>();
  /** Per figurine, the armed traps it was last told to step on. */
  const trapped = new Map<Id, Set<Id>>();

  const remember = (id: Id): void => {
    const t = store.token(id);
    if (t) places.set(id, [...t.p]);
    else {
      places.delete(id);
      standing.delete(id);
      trapped.delete(id);
    }
  };
  for (const t of store.tokens()) remember(t.id);

  // The store hears a server event before this watch does, so its view already holds the new place; what changed
  // without an event of the wire (the GM's own drag, a cast that lands, a snapshot) is taken in a moment later
  let dirty: Set<Id> | 'all' = new Set();
  let queued = false;
  const settle = (): void => {
    queued = false;
    if (dead) return;
    const ids = dirty === 'all' ? store.tokens().map((t) => t.id).concat([...places.keys()]) : [...dirty];
    dirty = new Set();
    for (const id of ids) remember(id);
  };
  const offStore = store.on(['tokens', 'moves'], (c: Change) => {
    if (dirty !== 'all') {
      if (c.ids) for (const id of c.ids) dirty.add(id);
      else dirty = 'all';
    }
    if (queued) return;
    queued = true;
    queueMicrotask(settle);
  });

  const owned = (id: Id): boolean => Boolean(store.charOf(id)?.owner);

  const mover = (id: Id): Mover | null => {
    const look = store.charOf(id)?.look;
    return look ? { r: baseRadius(look), h: lookHeight(look) } : null;
  };

  const pieceKind = (id: Id): 'thing' | 'wall' | 'floor' | null => ctx.pieces.get(id)?.kind ?? null;

  const nameOf = (id: Id): string => {
    const o = store.object(id);
    if (o && o.view !== 'absent') return o.name;
    const piece = ctx.pieces.get(id);
    return piece?.def?.name || (piece?.kind === 'wall' ? t('Стена') : t('Объект'));
  };

  /** What a player's page blocks with: records as the store holds them, and pieces of the scene file that have none. */
  const visibleBlockers = (): Blocker[] => {
    const list: Blocker[] = [];
    for (const o of store.objects()) if (blocksPlayers(o, pieceKind(o.id))) list.push(...layer.footprint(o.id));
    for (const piece of ctx.pieces.list()) {
      if (store.object(piece.key)) continue;
      if (piece.kind === 'wall' || (piece.kind === 'thing' && piece.def?.solid === true)) {
        list.push(...footprintOf(piece.key, undefined, ctx.pieces));
      }
    }
    return list;
  };

  const hiddenFootprints = (): Blocker[] => {
    const list: Blocker[] = [];
    for (const o of store.objects()) {
      if (o.view === 'gm' && o.hidden && !o.gone && o.wreck === null) list.push(...layer.footprint(o.id));
    }
    return list;
  };

  const passed = (id: Id, m: Mover, from: Vec3, to: Vec3): void => {
    if (!store.env().block || same(from, to)) return;
    const list = visibleBlockers();
    if (list.length === 0) return;
    const lm = loose(m);
    const held = new Set(inside(from, lm, list));
    let hit: Id | null = inside(to, lm, list).find((b) => !held.has(b)) ?? null;
    if (hit === null) {
      const leg = advance(from, to, lm, list);
      const short = Math.hypot(to[0] - leg.p[0], to[1] - leg.p[1], to[2] - leg.p[2]);
      if (leg.hit !== null && short > BLOCK.SKIN) hit = leg.hit;
    }
    if (hit !== null) table.toast(t`${store.nameOf(id)}: прошла сквозь «${nameOf(hit)}»`);
  };

  const stepped = (id: Id, m: Mover, to: Vec3): void => {
    const now = new Set(hiddenFootprints().filter((b) => onFoot(b, to, m)).map((b) => b.id));
    const before = standing.get(id) ?? new Set<Id>();
    for (const obj of now) if (!before.has(obj)) table.toast(t`${store.nameOf(id)} стоит на скрытом объекте «${nameOf(obj)}»`);
    standing.set(id, now);
  };

  /** The armed traps under a figurine at `to`: a zone by its area, a figure or a scene thing by its footprint. */
  const trapsAt = (m: Mover, to: Vec3): Array<{ id: Id; note: string }> => {
    const list: Array<{ id: Id; note: string }> = [];
    for (const o of store.objects()) {
      if (o.view !== 'gm' || o.gone || o.wreck !== null) continue;
      const trap = o.traits?.trap;
      if (trap == null || !trap.armed) continue;
      const on = o.body.kind === 'zone'
        ? inZone(o.body.area, o.p, o.ry, o.s, to, m.r)
        : layer.footprint(o.id).some((b) => onFoot(b, to, m));
      if (on) list.push({ id: o.id, note: trap.note.trim() });
    }
    return list;
  };

  /** The GM is told; the trap stays armed until he disarms it on the card: the table decides nothing. */
  const sprung = (id: Id, m: Mover, to: Vec3): void => {
    const now = trapsAt(m, to);
    const before = trapped.get(id) ?? new Set<Id>();
    for (const one of now) {
      if (before.has(one.id)) continue;
      table.toast(t`${store.nameOf(id)} наступила на ловушку «${nameOf(one.id)}»${one.note === '' ? '' : `: ${one.note}`}`);
    }
    trapped.set(id, new Set(now.map((t) => t.id)));
  };

  /** One final place of a figurine, from where this watch knew it before. */
  const arrived = (id: Id, from: Vec3 | undefined, to: Vec3): void => {
    if (!owned(id)) return;
    const m = mover(id);
    if (!m) return;
    if (from) passed(id, m, from, to);
    stepped(id, m, to);
    sprung(id, m, to);
  };

  store.wire.on('token:move', (move: TokenMove) => {
    if (dead) return;
    const t = store.token(move.id);
    // a figurine this page holds in hand does not take the server's place
    if (!t || !same(t.p, move.p)) return;
    if (move.final) arrived(move.id, places.get(move.id), move.p);
    places.set(move.id, [...move.p]);
  });

  store.wire.on('cast', (ev: CastEvent) => {
    if (dead || !ev.committed || !ev.move || !store.token(ev.caster.token)) return;
    arrived(ev.caster.token, ev.move.from, ev.move.to);
  });

  return {
    dispose() {
      dead = true;
      offStore();
    },
  };
}
