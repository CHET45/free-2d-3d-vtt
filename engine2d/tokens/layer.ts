// The figurines of a 2D map: a disc with the portrait and a rim in the figurine's colour, its plate (name and hit
// points, the common plates of engine/table/tokens/plates.ts), selection and moves. The table and its store are the
// common client's; this layer only draws and takes the pointer. Here its parts are joined and follow the store: ./state.ts
// what they share, ./figures.ts the entries and their motion, ./draw.ts (./paint.ts, ./discs.ts, ./portraits.ts) the
// picture, ./hand.ts the pointer, ./keys.ts the keys, ./geom.ts the sums.

import '../../engine/table/tokens/tokens.css';
import { createPlates } from '../../engine/table/tokens/plates.ts';
import type { Table } from '../../engine/table/table.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import { FT } from '../../shared/units.ts';
import type { App2d, DrawFrame } from '../app.ts';
import { combinePoses2d, samePoses2d } from '../fx/poses.ts';
import { drawFigures } from './draw.ts';
import { createFigures } from './figures.ts';
import { discRadius, pickAt } from './geom.ts';
import { createHand } from './hand.ts';
import { bindFigureKeys } from './keys.ts';
import { bareIn, createState, facesIn, inOrder, placeOf, SELECT_COLOR } from './state.ts';
import type { TokenLayer2d, TokenPose2d } from './types.ts';

export type { TokenLayer2d, TokenPose2d } from './types.ts';

export function attachTokens2d(table: Table<App2d>): TokenLayer2d {
  const { ctx, store } = table;
  const state = createState();
  const { entries, marks } = state;
  const plates = createPlates(ctx.ui.labelLayer);
  const drops = new Set<(id: Id, p: Vec3, from: [number, number]) => void>();
  const drawn = new Set<(f: DrawFrame) => void>();
  const poseChannels = new Map<string, ReadonlyMap<Id, TokenPose2d>>();
  /** The one in hand, its way and read-out: to be drawn again, or gone. */
  const markHand = (): void => {
    ctx.markDirty('over');
    ctx.markDirty('tools');
  };
  const { refresh, syncAll, wake } = createFigures(table, state, plates, markHand);
  const offDraw = drawFigures(table, state, plates, drawn);
  const { pick, land, letGo, takeBack, off: offHand } = createHand(table, state, drops, markHand, wake);
  const offKeys = bindFigureKeys(table, state, { land, takeBack }, markHand, wake);

  // the ruler ends on a figurine and counts its height
  ctx.setFigureAt((x, z) => {
    const on = pickAt(inOrder(state, store.selection()).map((e) => ({ id: e.d.id, x: e.x, z: e.z, r: e.r, height: e.height })), x, z);
    return on && { id: on.id, p: [on.x, on.z], lift: on.height * FT };
  });

  const offs: Array<() => void> = [
    () => ctx.setFigureAt(null),
    ...offDraw,
    ...offHand,
    ...offKeys,
    // at once where they stand: nothing glides from one floor to another
    // a figurine the keys lead goes back first: its cells were streamed, the table hears of it
    ctx.floors.onChange(() => {
      if (state.drag?.keys) takeBack(true);
      syncAll(true);
    }),
    store.on('tokens', (c) => {
      if (c.ids) c.ids.forEach((id) => refresh(id));
      else syncAll();
    }),
    store.on('chars', (c) => {
      letGo();
      if (!c.ids) return syncAll();
      for (const charId of c.ids) for (const t of store.tokensOf(charId)) refresh(t.id);
    }),
    store.on('settings', () => {
      letGo();
      syncAll();
    }),
    store.on('turn', () => syncAll()),
    store.on('phase', () => syncAll()),
    store.on('moves', (c) => {
      if (!c.ids) return syncAll();
      for (const id of c.ids) refresh(id, c.snap === true);
    }),
    store.on('selection', () => ctx.markDirty('tokens')),
  ];
  ctx.onToggle((id) => {
    if (state.live && id === 'labels') ctx.markDirty('tokens');
  });

  syncAll();
  table.refresh();

  return {
    pick: (px, py, touch) => pick(px, py, touch)?.d.id ?? null,
    at(id) {
      const e = entries.get(id);
      return e ? placeOf(state, e) : null;
    },
    landing(id) {
      const e = entries.get(id);
      if (!e) return null;
      return state.drag?.id === id ? [state.drag.to[0], state.drag.to[1]] : placeOf(state, e);
    },
    rest(id) {
      const e = entries.get(id);
      return e ? [e.x, e.z] : null;
    },
    radius: (id) => entries.get(id)?.r ?? discRadius(1, ctx.map.grid.step),
    lift: (id) => (entries.get(id)?.height ?? 0) * FT,
    facing: (id) => (state.drag?.moved && state.drag.id === id ? state.drag.ry : entries.get(id)?.ry ?? 0),
    shows(id) {
      const e = entries.get(id);
      return e !== undefined && facesIn(state, e);
    },
    named(id) {
      const e = entries.get(id);
      return e !== undefined && !bareIn(state, e);
    },
    ids: () => [...entries.keys()],
    visual(id, except) {
      const e = entries.get(id);
      if (!e) return null;
      const pose = (except ? combinePoses2d(poseChannels, except) : state.poses).get(id);
      const at = placeOf(state, e);
      return { x: at[0] + (pose?.dx ?? 0), z: at[1] + (pose?.dz ?? 0), radius: e.r * (pose?.scale ?? 1),
        facing: (state.drag?.moved && state.drag.id === id ? state.drag.ry : e.ry) + (pose?.turn ?? 0), alpha: pose?.alpha ?? 1 };
    },
    setPoses(next, channel = 'cast') {
      if (next.size) poseChannels.set(channel, next);
      else poseChannels.delete(channel);
      const combined = combinePoses2d(poseChannels);
      if (samePoses2d(state.poses, combined)) return;
      state.poses = combined;
      ctx.markDirty('tokens');
    },
    mark(by, ids, color = SELECT_COLOR) {
      if (ids.length === 0) {
        if (marks.delete(by)) ctx.markDirty('tokens');
        return;
      }
      // the aim marks on every move of the pointer: the same set in the same colour draws nothing anew
      const was = marks.get(by);
      if (was && was.color === color && was.ids.size === ids.length && ids.every((id) => was.ids.has(id))) return;
      marks.set(by, { ids: new Set(ids), color });
      ctx.markDirty('tokens');
    },
    land,
    onDrop(fn) {
      drops.add(fn);
      return () => drops.delete(fn);
    },
    onDraw(fn) {
      drawn.add(fn);
      return () => drawn.delete(fn);
    },
    platesUnder: () => plates.under(),
    platesShown: () => plates.shown(),
    held: () => (state.drag?.moved ? state.drag.id : null),
    heldFrom: () => (state.drag?.moved ? [state.drag.from[0], state.drag.from[1]] : null),
    hidePlates(fn) {
      if (fn === null && state.plateHidden === null) return;
      state.plateHidden = fn;
      ctx.markDirty('tokens');
    },
    yieldTo(fn) {
      state.beside = fn;
    },
    setNote(text, warn = false, way) {
      const next = text ? { text, warn, way: way ?? null } : null;
      if (next?.text === state.note?.text && next?.warn === state.note?.warn && next?.way?.m === state.note?.way?.m) return;
      state.note = next;
      ctx.markDirty('tools');
    },
    dispose() {
      if (!state.live) return;
      state.live = false;
      for (const off of offs.splice(0).reverse()) off();
      plates.dispose();
      entries.clear();
      drops.clear();
      drawn.clear();
    },
  };
}
