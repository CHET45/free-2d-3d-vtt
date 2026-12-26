// The figurines without a mouse: Tab on the map chooses the viewer's one after another, the arrows carry the chosen one a
// cell at a time as the hand does (the same moves to the table, the same read-out), Enter puts it, Escape gives it back; Q
// and E turn it.

import type { KeyPress } from '../../engine/input-core.ts';
import { ARROWS, createEdgeHold, cycle, edgeShift, enterOnStage, onStage } from '../../engine/stage-keys.ts';
import { wrapAngle } from '../../engine/table/tokens/math.ts';
import type { Table } from '../../engine/table/table.ts';
import { t } from '../../shared/i18n.ts';
import type { Id } from '../../shared/model.ts';
import type { App2d } from '../app.ts';
import { panBy } from '../view.ts';
import { clamp, facingOf, snapPoint } from './geom.ts';
import type { Hand } from './hand.ts';
import type { LayerState } from './state.ts';

const KEY_HINT = t('Стрелки — шаг · Enter — поставить · Esc — отмена');
/** One press of Q or E turns the selected figurine by this much; Q turns it to its left. */
const TURN_STEP = Math.PI / 4;

/** Returns the removals. */
export function bindFigureKeys(
  table: Table<App2d>, state: LayerState, { land, takeBack }: Pick<Hand, 'land' | 'takeBack'>, markHand: () => void, wake: () => void,
): Array<() => void> {
  const { ctx, store } = table;
  const { entries } = state;
  const top = ctx.root.querySelector<HTMLCanvasElement>('canvas.map2d-tools');

  const turn = (by: number) => (k: KeyPress): boolean => {
    const id = store.selection();
    const token = id === null ? undefined : store.token(id);
    if (id === null || !token || k.repeat || state.drag) return false;
    if (!store.canAct(id)) {
      const why = entries.get(id)?.d.blocked ?? null;
      if (why !== null) ctx.ui.flashHint(why);
      return why !== null;
    }
    store.drop(id, [token.p[0], token.p[1], token.p[2]], wrapAngle(token.ry + by));
    return true;
  };

  /** The figurines Tab goes through on the map: the viewer's own (the GM: every one he may move), in the table's order. */
  const leadable = (): Id[] => store.tokens().map((tk) => tk.id).filter((id) => {
    const d = entries.get(id)?.d;
    return d !== undefined && (d.own || (table.role === 'gm' && d.canMove));
  });
  const tabKey = (k: KeyPress): boolean => {
    if (document.activeElement !== top || ctx.input.mode() !== null) return false;
    if (state.drag !== null) {
      ctx.ui.flashHint(KEY_HINT);
      return true;
    }
    const next = cycle(leadable(), store.selection(), k.shift);
    const e = next === null ? undefined : entries.get(next);
    // past the last one the focus leaves the map, and the one chosen stays so
    if (!e) return false;
    store.select(next);
    // the ring round it is drawn on the canvas: a screen reader hears the name
    ctx.ui.flashHint(store.nameOf(e.d.id));
    const [sx, sy] = ctx.toScreen(e.x, e.z);
    const r = ctx.room();
    // as «показать на сцене»: a camera the GM holds stays
    if (sx < r.x || sy < r.y || sx > r.x + r.w || sy > r.y + r.h) table.focusToken(e.d.id);
    return true;
  };
  /** An arrow: the chosen figurine is taken in hand by the keys and goes one cell that way; false leaves it to the map. */
  const stepKey = (dx: number, dz: number) => (k: KeyPress): boolean => {
    if (k.handled || ctx.input.mode() !== null || !onStage()) return false;
    // a hand holds one: the arrows wait for it
    if (state.drag !== null && !state.drag.keys) return true;
    const id = state.drag?.id ?? store.selection();
    const e = id === null ? undefined : entries.get(id);
    if (!e || id === null) return false;
    if (!e.d.canMove) {
      // another's figurine is only looked at: the arrows move the map
      if (e.d.own && e.d.blocked) ctx.ui.flashHint(e.d.blocked);
      return e.d.own;
    }
    const { grid } = ctx.map;
    const [x0, z0] = state.drag?.to ?? [e.x, e.z];
    const wx = x0 + dx * grid.step;
    const wz = z0 + dz * grid.step;
    const to = grid.snap ? snapPoint(wx, wz, grid, e.cells, ctx.size.w, ctx.size.h) : [clamp(wx, 0, ctx.size.w), clamp(wz, 0, ctx.size.h)] as [number, number];
    // the edge of the map
    if (to[0] === x0 && to[1] === z0) return true;
    let d = state.drag;
    if (d === null) {
      d = { id, from: [e.x, e.z], ry0: e.ry, ox: 0, oz: 0, to: [e.x, e.z], hand: [e.x, e.z], ry: e.ry, moved: true, touch: false, edge: createEdgeHold(), keys: true };
      state.drag = d;
      store.hold(id);
      ctx.ui.flashHint(KEY_HINT);
    }
    d.to = to;
    d.hand = [to[0], to[1]];
    d.ry = facingOf(to[0] - d.from[0], to[1] - d.from[1], d.ry0);
    store.moveToken(id, [to[0], ctx.floors.now().y, to[1]], d.ry);
    // the spot stays on the screen: the map slides when it comes near an edge of what the panels leave open
    const [sx, sy] = ctx.toScreen(to[0], to[1]);
    const [px, py] = edgeShift(sx, sy, ctx.room());
    if ((px !== 0 || py !== 0) && !ctx.locked()) ctx.setView(panBy(ctx.view(), -px, -py));
    ctx.markDirty('tokens');
    markHand();
    return true;
  };
  /** Enter: the figurine the arrows lead is put on its spot, as a hand lets it go. */
  const putKey = (k: KeyPress): boolean => {
    const d = state.drag;
    if (d === null || !d.keys || k.handled || ctx.input.mode() !== null || !enterOnStage()) return false;
    state.drag = null;
    if (entries.has(d.id)) {
      land(d.id, d.to[0], d.to[1], d.ry);
      store.select(d.id);
    } else store.release(d.id);
    ctx.markDirty('tokens');
    markHand();
    wake();
    return true;
  };

  /** The page lost the keys (another window, a hidden tab): a figurine the keys lead goes back, as a hand's does. */
  const keysGone = (): void => {
    if (state.drag?.keys) takeBack(true);
  };
  const keysBack = (): void => {
    if (document.visibilityState === 'hidden') keysGone();
  };
  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hasWindow) window.addEventListener('blur', keysGone);
  document.addEventListener('visibilitychange', keysBack);

  return [
    () => {
      if (hasWindow) window.removeEventListener('blur', keysGone);
      document.removeEventListener('visibilitychange', keysBack);
    },
    ctx.input.bindKey('KeyQ', turn(TURN_STEP)),
    ctx.input.bindKey('KeyE', turn(-TURN_STEP)),
    ctx.input.bindKey('Tab', tabKey),
    // a tool taken while the keys lead a figurine: it goes back, as with Escape
    ctx.input.onMode((mode) => {
      if (mode !== null && state.drag?.keys) takeBack(true);
    }),
    // before the arrows of the map (engine/stage-keys.ts): the chosen figurine goes, else the map
    ...Object.entries(ARROWS).map(([code, [dx, dz]]) => ctx.input.bindKey(code, stepKey(dx, dz), 20)),
    ...['Enter', 'NumpadEnter'].map((code) => ctx.input.bindKey(code, putKey, 20)),
  ];
}
