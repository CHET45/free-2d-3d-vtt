// The hand on the figurines: what the pointer is over, a drag from cell to cell with the map sliding at its edge, putting
// down and giving back, the right click's menu.

import type { Gesture, Pointer } from '../../engine/input-core.ts';
import { createEdgeHold, edgeShift, SLIDE_EDGE_PX } from '../../engine/stage-keys.ts';
import { isTouch } from '../../engine/shell/phone.ts';
import { rightClick } from '../../engine/table/tokens/math.ts';
import type { Table } from '../../engine/table/table.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import type { App2d } from '../app.ts';
import { panBy } from '../view.ts';
import { clamp, facingOf, pickAt, snapPoint } from './geom.ts';
import { type Drag, type Entry, facesIn, inOrder, type LayerState } from './state.ts';
import type { TokenLayer2d } from './types.ts';

/** At the very edge the map slides this fast, CSS pixels a second. */
const SLIDE_PX_S = 700;
/** The pointer catches a figurine this far past its rim, CSS pixels; a finger is wide. */
const PICK_SLACK_PX = 4;
const PICK_TOUCH_PX = 12;

export interface Hand {
  pick(px: number, py: number, touch?: boolean): Entry | null;
  land: TokenLayer2d['land'];
  /** The table went on pause with a figurine in this hand, or its character is another's now: it glides back, and the rest of the gesture means nothing. */
  letGo(): void;
  /** The figurine in the hand glides back; `tell`: the spots it went through were streamed, so the table hears of it, unless somebody else put it elsewhere meanwhile. */
  takeBack(tell: boolean): void;
  off: Array<() => void>;
}

/** `drops`: told of every final spot; `markHand` and `wake`: what is to be drawn again (./figures.ts). */
export function createHand(
  table: Table<App2d>, state: LayerState, drops: ReadonlySet<(id: Id, p: Vec3, from: [number, number]) => void>, markHand: () => void, wake: () => void,
): Hand {
  const { ctx, store } = table;
  const { entries } = state;

  const pickEntry = (px: number, py: number, touch = false): Entry | null => {
    const [x, z] = ctx.toMap(px, py);
    const slack = (touch ? PICK_TOUCH_PX : PICK_SLACK_PX) / ctx.view().scale;
    // one that an effect or the fog hides from who does not lead it is not to be found with the pointer either
    const list = inOrder(state, store.selection()).filter((e) => facesIn(state, e) || store.canCast(e.d.id)).map((e) => ({ id: e.d.id, x: e.x + e.ox, z: e.z + e.oz, r: e.r, e }));
    return pickAt(list, x, z, slack)?.e ?? null;
  };

  /** The door a click takes instead of the figurine `e` beside it: past the disc's own rim, where the door is nearer. */
  const doorBy = (e: Entry | null, { x: px, y: py }: Pointer): ReturnType<LayerState['beside']> => {
    if (!e) return null;
    const [x, z] = ctx.toMap(px, py);
    const off = Math.hypot(x - e.x - e.ox, z - e.z - e.oz) - e.r;
    const door = off > 0 ? state.beside(px, py) : null;
    return door && door.gap < off ? door : null;
  };

  const handAt = (p: Pointer, d: Drag): [number, number] => {
    const [mx, mz] = ctx.toMap(p.x, p.y);
    return [clamp(mx + d.ox, 0, ctx.size.w), clamp(mz + d.oz, 0, ctx.size.h)];
  };
  const landing = (e: Entry, p: Pointer, [x, z]: [number, number]): [number, number] =>
    (p.alt || !ctx.map.grid.snap ? [x, z] : snapPoint(x, z, ctx.map.grid, e.cells, ctx.size.w, ctx.size.h));

  /** Where a figurine stands from now on; its disc glides there from where it is shown. */
  const put = (e: Entry, x: number, z: number, ry: number, shown?: { x: number; z: number }): void => {
    Object.assign(e, { x, z, ry, ox: shown ? shown.x - x : 0, oz: shown ? shown.z - z : 0 });
  };

  const land = (id: Id, x: number, z: number, ry: number, shown?: { x: number; z: number }): void => {
    const e = entries.get(id);
    if (!e) return;
    const from: [number, number] = [e.x, e.z];
    put(e, x, z, ry, shown);
    const p: Vec3 = [x, ctx.floors.now().y, z];
    // the group that goes along is one step of the GM's Ctrl+Z with it
    store.asStep(() => {
      store.drop(id, p, ry);
      for (const fn of [...drops]) fn(id, p, from);
    });
  };

  /** A finger carrying a figurine near an edge of the open map: the map slides that way under it, only while it stays there. */
  let sliding: { d: Drag; q: Pointer; gesture: Gesture } | null = null;
  const near = (q: Pointer): [number, number] => edgeShift(q.x, q.y, ctx.room(), SLIDE_EDGE_PX);
  const slide = (d: Drag, q: Pointer, gesture: Gesture): void => {
    d.edge(near(q), q);
    const ticking = sliding !== null;
    sliding = { d, q, gesture };
    if (ticking) return;
    const off = ctx.addFrame((dt) => {
      const s = sliding;
      const at = s ? near(s.q) : [0, 0] as const;
      // the GM holds the players' camera: the map stays
      if (!s || state.drag !== s.d || s.d.over || ctx.locked() || (at[0] === 0 && at[1] === 0)) {
        sliding = null;
        off();
        return false;
      }
      const [sx, sy] = s.d.edge(at, s.q, dt);
      // near an edge that does not count yet: a finger that rests there makes it count
      if (sx === 0 && sy === 0) return true;
      // the deeper into the edge, the faster, up to SLIDE_PX_S
      const k = (dt * SLIDE_PX_S) / SLIDE_EDGE_PX;
      const cap = (v: number): number => clamp(v, -SLIDE_EDGE_PX, SLIDE_EDGE_PX) * k;
      const before = ctx.view();
      const want = panBy(before, -cap(sx), -cap(sy));
      ctx.setView(want);
      const after = ctx.view();
      // the map's own edge: asked to move, it stays (a first frame of no time asks nothing)
      if ((want.x !== before.x || want.z !== before.z) && after.x === before.x && after.z === before.z) {
        sliding = null;
        off();
        return false;
      }
      // the finger stands still over a map that moved: the figurine goes on with it
      s.gesture.move(s.q);
      return true;
    });
  };
  const letGo = (): void => {
    if (state.drag !== null && !store.canAct(state.drag.id)) takeBack(false);
  };

  const takeBack = (tell: boolean): void => {
    if (state.drag === null) return;
    const { id, hand, from, ry0 } = state.drag;
    state.drag.over = true;
    state.drag = null;
    const e = entries.get(id);
    if (e && tell) {
      put(e, from[0], from[1], ry0, { x: hand[0], z: hand[1] });
      store.putBack(id, [from[0], ctx.floors.now().y, from[1]], ry0);
    } else {
      if (e) put(e, e.x, e.z, e.ry, { x: hand[0], z: hand[1] });
      store.release(id);
    }
    ctx.markDirty('tokens');
    markHand();
    wake();
  };

  const setHovered = (id: Id | null): void => {
    if (state.hovered === id) return;
    state.hovered = id;
    ctx.markDirty('tokens');
  };

  const offLayer = ctx.input.layer({
    hover(p) {
      const by = pickEntry(p.x, p.y);
      const e = doorBy(by, p) ? null : by;
      setHovered(e?.d.id ?? null);
      if (!e) return null;
      return { cursor: e.d.canMove ? 'grab' : 'pointer' };
    },
    down(p): Gesture | null {
      if (p.button !== 0) return null;
      // a press on the map while the arrows lead one: it goes back, as with Escape
      if (state.drag?.keys) takeBack(true);
      const e = pickEntry(p.x, p.y, !p.mouse);
      if (!e) return null;
      if (!e.d.canMove) {
        if (e.d.blocked) ctx.ui.flashHint(e.d.blocked);
        return null;
      }
      const [mx, mz] = ctx.toMap(p.x, p.y);
      const id = e.d.id;
      const d: Drag = { id, from: [e.x, e.z], ry0: e.ry, ox: e.x - mx, oz: e.z - mz, to: [e.x, e.z], hand: [e.x, e.z], ry: e.ry, moved: false, touch: !p.mouse, edge: createEdgeHold() };
      if (d.touch) d.edge(near(p));
      const gesture: Gesture = {
        cursor: 'grabbing',
        move(q) {
          if (!entries.has(id) || d.over) return;
          if (!d.moved) {
            d.moved = true;
            state.drag = d;
            store.hold(id);
            ctx.markDirty('tokens');
          }
          d.hand = handAt(q, d);
          const to = landing(e, q, d.hand);
          // from cell to cell: within one there is nothing to tell
          if (to[0] !== d.to[0] || to[1] !== d.to[1]) {
            d.to = to;
            d.ry = facingOf(to[0] - d.from[0], to[1] - d.from[1], d.ry0);
            store.moveToken(id, [to[0], ctx.floors.now().y, to[1]], d.ry);
            ctx.markDirty('tokens');
          }
          markHand();
          if (d.touch) slide(d, q, gesture);
        },
        end(_q, how) {
          if (d.over) return;
          if (state.drag === d) state.drag = null;
          if (!entries.has(id)) {
            store.release(id);
            markHand();
            return;
          }
          const door = how === 'tap' ? doorBy(e, p) : null;
          if (door?.tap) {
            // as a click past the figurines that lands on a door
            store.select(null);
            door.tap();
          } else if (how === 'tap') {
            store.select(id);
          } else if (how === 'drop' && d.moved) {
            land(id, d.to[0], d.to[1], d.ry, { x: d.hand[0], z: d.hand[1] });
            store.select(id);
          } else if (d.moved) {
            // the browser took the gesture away: the spots it went through were streamed, so it goes back by a move of its own
            put(e, d.from[0], d.from[1], d.ry0, { x: d.hand[0], z: d.hand[1] });
            store.putBack(id, [d.from[0], ctx.floors.now().y, d.from[1]], d.ry0);
          } else {
            store.release(id);
          }
          ctx.markDirty('tokens');
          markHand();
          wake();
        },
      };
      return gesture;
    },
    click(p) {
      const e = pickEntry(p.x, p.y, !p.mouse);
      if (e && !doorBy(e, p)?.tap) {
        store.select(e.d.id);
        return true;
      }
      if (store.selection() !== null) store.select(null);
      return false;
    },
    hold(p) {
      const e = pickEntry(p.x, p.y, true);
      if (e) table.records.figurineMenu(e.d.id, p.x, p.y);
      return e !== null;
    },
  }, 100);

  // A right click on a figurine opens its menu («Записать») on the release, on the map beside them the menu of the spot; a right drag stays the map's pan
  const top = ctx.root.querySelector<HTMLCanvasElement>('canvas.map2d-tools');
  let rightDown: { x: number; y: number } | null = null;
  /** The last two presses of the left button: whether each met a free table. A click that aimed or drew is no half of a double one. */
  let free: [boolean, boolean] = [false, false];
  // heard on the way down to the canvas: a press that takes a figurine or that a mode uses stops there (input.ts)
  const counted = (ev: PointerEvent): void => {
    if (ev.button === 0) free = [free[1], ev.target === top && ctx.input.mode() === null];
  };
  const pressed = (ev: PointerEvent): void => {
    rightDown = ev.button === 2 ? { x: ev.clientX, y: ev.clientY } : null;
  };
  const released = (ev: PointerEvent): void => {
    if (ev.button !== 2) return;
    const down = rightDown;
    rightDown = null;
    if (!rightClick(down, { x: ev.clientX, y: ev.clientY }) || ctx.input.mode() !== null || state.drag) return;
    const e = pickEntry(ev.clientX, ev.clientY);
    if (e) table.records.figurineMenu(e.d.id, ev.clientX, ev.clientY);
    else table.slots.mapMenu?.(ev.clientX, ev.clientY);
  };
  const twice = (ev: MouseEvent): void => {
    // a finger has the menu under a hold, and two quick taps are often two taps
    if (ev.button !== 0 || isTouch() || !free[0] || !free[1] || ctx.input.mode() !== null || state.drag) return;
    const e = pickEntry(ev.clientX, ev.clientY);
    if (e) table.records.figurineSheet(e.d.id);
  };
  const left = (): void => setHovered(null);
  ctx.root.addEventListener('pointerdown', counted, { capture: true, passive: true });
  top?.addEventListener('pointerdown', pressed, { capture: true, passive: true });
  top?.addEventListener('pointerup', released);
  top?.addEventListener('dblclick', twice);
  top?.addEventListener('pointerleave', left, { passive: true });

  return {
    pick: pickEntry, land, letGo, takeBack,
    off: [
      offLayer,
      ctx.input.bindKey('Escape', () => {
        if (state.drag === null) return false;
        takeBack(true);
        return true;
      }, 30),
      ctx.input.bindKey('Escape', () => {
        if (store.selection() === null) return false;
        store.select(null);
        return true;
      }, 10),
      () => ctx.root.removeEventListener('pointerdown', counted, { capture: true }),
      () => top?.removeEventListener('pointerdown', pressed, { capture: true }),
      () => top?.removeEventListener('pointerup', released),
      () => top?.removeEventListener('dblclick', twice),
      () => top?.removeEventListener('pointerleave', left),
    ],
  };
}
