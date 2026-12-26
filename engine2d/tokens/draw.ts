// The picture of the figurines: discs on the layer `tokens` with the plates over them, the one in hand on `over`, its way
// and read-out on `tools`.

import { faceNumber } from '../../shared/encounter.ts';
import { onTv } from '../../engine/net/player-key.ts';
import { pageBox } from '../../engine/shell/ui-scale.ts';
import { plateLevel } from '../../engine/table/tokens/math.ts';
import type { Plates, ScreenPlateItem } from '../../engine/table/tokens/plates.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d, DrawFrame } from '../app.ts';
import { createDiscs } from './discs.ts';
import { clamp, moveLabel, type Over, platePlace } from './geom.ts';
import { paintDisc, paintHeight, paintNumber, paintRing, paintShadow, paintTurn, rimOf } from './paint.ts';
import { createPortraits } from './portraits.ts';
import { partPlates, type Standing } from './sides.ts';
import { BARE_COLOR, type Drag, type Entry, inOrder, type LayerState, placeOf, SELECT_COLOR } from './state.ts';
import type { TokenPose2d } from './types.ts';

/** A disc this wide on screen (radius, CSS px) reads as near: every plate with its name. */
const NEAR_PX = 22;
/** From this radius the names of the party and of the GM's view; under it dots. */
const MID_PX = 14;
/** From this radius a disc has room for the number of one of several alike. */
const NUMBER_PX = 8;
/** The read-out of a move under a finger stands this far over it, CSS pixels. */
const FINGER_PX = 48;

/** A plate as it is placed, with its figurine: the middle and the radius of the disc on the screen. */
interface PlateAt extends ScreenPlateItem {
  e: Entry;
  sy: number;
  r: number;
  /** What it may show if its neighbours leave it room, the most first. */
  wants: ReadonlyArray<'name' | 'word'>;
}

/** `drawn`: called after each frame of the figurines. Returns the removals. */
export function drawFigures(table: Table<App2d>, state: LayerState, plates: Plates, drawn: ReadonlySet<(f: DrawFrame) => void>): Array<() => void> {
  const { ctx, store } = table;
  const { entries, marks } = state;
  const discs = createDiscs();
  const picture = createPortraits(() => {
    if (state.live) ctx.markDirty('tokens');
  });

  /** Whose plate says the name now: the others alike show their number on the disc. */
  const named = new Set<string>();

  const drawDisc = (g: CanvasRenderingContext2D, f: DrawFrame, e: Entry, x: number, z: number, alpha: number, pose?: TokenPose2d): void => {
    const [sx, sy] = f.toScreen(x + (pose?.dx ?? 0), z + (pose?.dz ?? 0));
    const rp = e.r * f.view.scale * (pose?.scale ?? 1);
    alpha *= pose?.alpha ?? 1;
    if (alpha <= 0.01) return;
    // off the screen with its rings and notch
    const far = rp * 1.4 + 8;
    const off = far + f.pad;
    if (sx < -off || sy < -off || sx > f.screen.w + off || sy > f.screen.h + off) return;
    const ry = e.ry + (pose?.turn ?? 0);
    const color = e.d.look?.color ?? BARE_COLOR;
    g.globalAlpha = alpha * (e.d.hidden ? 0.5 : 1);
    if (rp < 3) {
      g.fillStyle = color;
      g.beginPath();
      g.arc(sx, sy, 3, 0, Math.PI * 2);
      g.fill();
      return;
    }
    const img = picture(e.picture);
    const turn = pose?.turn ?? 0;
    const letter = (e.d.monogram || e.d.name).slice(0, 1).toUpperCase();
    const look = {
      key: `${img ? e.picture : `:${letter}`}|${color}|${e.d.hidden ? 1 : 0}${e.d.down ? 'x' : ''}|${e.r}`,
      paint: (c: CanvasRenderingContext2D, r: number) => paintDisc(c, r, { img, letter, color, hidden: e.d.hidden, turn, down: e.d.down === true }),
    };
    if (turn === 0) discs.draw(g, look, sx, sy, rp, f.dpr, f.moving || (pose?.scale ?? 1) !== 1);
    else {
      // an effect turns the portrait itself: such a disc is another one every frame
      g.save();
      g.translate(sx, sy);
      look.paint(g, rp);
      g.restore();
    }
    const rim = rimOf(rp);
    if (rp >= 8) {
      const fx = Math.sin(ry);
      const fz = Math.cos(ry);
      const tip = rp + rim * 1.5;
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(sx + fx * tip, sy + fz * tip);
      g.lineTo(sx + fx * (rp - rim) - fz * rim * 1.4, sy + fz * (rp - rim) + fx * rim * 1.4);
      g.lineTo(sx + fx * (rp - rim) + fz * rim * 1.4, sy + fz * (rp - rim) - fx * rim * 1.4);
      g.closePath();
      g.fill();
    }
    if (e.height > 0 && rp >= 8) paintHeight(g, sx + rp * 0.7, sy + rp * 0.7, `↑${e.height}`, color);
    for (const m of marks.values()) {
      if (!m.ids.has(e.d.id)) continue;
      paintRing(g, sx, sy, rp + rim + 4, 3, m.color);
    }
    if (e.d.id === store.selection()) paintRing(g, sx, sy, rp + rim + 2, 2, SELECT_COLOR);
    else if (e.d.id === state.hovered) paintRing(g, sx, sy, rp + rim + 1.5, 1.5, 'rgba(255,255,255,0.8)');
    if (rp >= NUMBER_PX && ctx.state.labels !== false && !named.has(e.d.id) && !bare(e)) {
      const n = faceNumber(e.d.monogram, e.d.name);
      if (n !== null) paintNumber(g, sx - rp * 0.75, sy - rp * 0.75, n);
    }
    g.globalAlpha = 1;
  };

  /** The mark of whose turn it is, under all the discs: a neighbour is never covered. Of one that is not to be seen here it says nothing. */
  const drawTurn = (g: CanvasRenderingContext2D, f: DrawFrame, e: Entry | undefined): void => {
    if (!e || !facing(e)) return;
    const pose = state.poses.get(e.d.id);
    const [x, z] = placeOf(state, e);
    const [sx, sy] = f.toScreen(x + (pose?.dx ?? 0), z + (pose?.dz ?? 0));
    paintTurn(g, sx, sy, Math.max(3, e.r * f.view.scale * (pose?.scale ?? 1)));
  };
  const turnOf = (): Entry | undefined => entries.get(store.turn()?.queue?.at ?? '');

  const tv = table.role === 'player' && onTv();
  /** Looked for before the others: the viewer's own figurine (of a television's the whole party) and the one whose turn it is. */
  const firstNamed = (e: Entry): boolean => (tv ? e.d.pc : e.d.own) || e.d.id === store.turn()?.queue?.at;

  /** The spot the one in hand would stand on, under the figurines. */
  const drawLanding = (g: CanvasRenderingContext2D, f: DrawFrame, at: readonly [number, number], r: number): void => {
    const [x, y] = f.toScreen(at[0], at[1]);
    const rp = Math.max(4, r * f.view.scale);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.beginPath();
    g.arc(x, y, rp, 0, Math.PI * 2);
    g.fill();
    paintRing(g, x, y, rp, 2, 'rgba(255,255,255,0.85)');
  };

  /** Neither a plate nor a place's label minds it: an effect has it, or the fog. */
  const bare = (e: Entry): boolean => {
    const pose = state.poses.get(e.d.id);
    return (pose !== undefined && (!pose.chrome || pose.alpha <= 0.01)) || (state.plateHidden?.(e.d.id, e.x, e.z) ?? false);
  };

  /** Its disc is there to be seen, with its letter or face. */
  const facing = (e: Entry): boolean => (state.poses.get(e.d.id)?.alpha ?? 1) > 0.01 && !(state.plateHidden?.(e.d.id, e.x, e.z) ?? false);

  /** The bar of the round over the map, as the shell laid it out last. */
  let over: Over | null = null;
  const readOver = (): void => {
    const box = pageBox(ctx.ui.shell.strip);
    const now = box.width > 0 && box.height > 0 ? { left: box.left, right: box.right, bottom: box.bottom } : null;
    if (now?.left === over?.left && now?.right === over?.right && now?.bottom === over?.bottom) return;
    over = now;
    ctx.markDirty('tokens');
  };
  ctx.ui.shell.onChange(readOver);
  readOver();

  /** Nothing moves: no hand, no glide, no path, no effect that leads one. */
  const resting = (f: DrawFrame): boolean => {
    if (f.moving || state.drag !== null) return false;
    for (const e of entries.values()) {
      if (e.ox !== 0 || e.oz !== 0 || e.x !== e.d.p[0] || e.z !== e.d.p[2]) return false;
      const pose = state.poses.get(e.d.id);
      if (pose !== undefined && (pose.dx !== 0 || pose.dz !== 0)) return false;
    }
    return true;
  };

  /** Neighbours whose plates lie on each other part; true when one changed its place. Another zoom chooses anew. The one read in full keeps its place for later and moves nobody. */
  const partSides = (items: readonly PlateAt[], scale: number): boolean => {
    if (!items.some((i) => i.wants.length > 0)) return false;
    plates.measureNames(items.filter((i) => i.wants.length > 0).map((i) => i.id));
    const list: Standing[] = [];
    const mine = items.filter((i) => i.e.d.own);
    for (const { id, e, x, sy, r, wants, level } of items) {
      // of what the fog closes or an effect made invisible the map tells nothing, not by a neighbour's name either
      if (wants.length === 0 && !facing(e)) continue;
      const sizes = wants.flatMap((show) => {
        const size = show === 'name' ? plates.nameSize(id) : plates.wordSize(id);
        return size ? [{ show, ...size }] : [];
      });
      const stood = e.side?.x === e.x && e.side.z === e.z && e.side.scale === scale;
      list.push({ id, x, y: sy, r, sizes, pc: e.d.pc, first: firstNamed(e), far: mine.length ? Math.min(...mine.map((m) => Math.hypot(m.x - x, m.sy - sy))) : e.d.id === store.turn()?.queue?.at ? -1 : 0, place: stood ? e.side! : null, ...(level === 'full' ? { still: true } : {}) });
    }
    let changed = false;
    for (const [id, { side, show }] of partPlates(list)) {
      const e = entries.get(id)!;
      if (side !== e.side?.side || show !== e.side.show) changed = true;
      e.side = { side, show, x: e.x, z: e.z, scale };
    }
    return changed;
  };

  const placePlates = (f: DrawFrame): void => {
    let items = plateItems(f);
    plates.placeScreen(items, f.screen.w, f.screen.h, f.pad);
    if (resting(f) && partSides(items, f.view.scale)) plates.placeScreen((items = plateItems(f)), f.screen.w, f.screen.h, f.pad);
    named.clear();
    for (const { id, level } of items) if (level === 'name' || level === 'full') named.add(id);
  };

  const plateItems = (f: DrawFrame): PlateAt[] => {
    const sel = store.selection();
    const items: PlateAt[] = [];
    for (const e of entries.values()) {
      const pose = state.poses.get(e.d.id);
      const [ex, ez] = placeOf(state, e);
      const [sx, sy] = f.toScreen(ex + (pose?.dx ?? 0), ez + (pose?.dz ?? 0));
      const rp = e.r * f.view.scale * (pose?.scale ?? 1);
      // the one in hand goes without: the hand knows whom it holds, and a node moved at every picture is dear
      const hide = bare(e) || state.drag?.id === e.d.id;
      const active = e.d.id === sel || e.d.id === state.hovered;
      // the zoom stands in for the 3D camera's distance: a small disc is far (the whole auction map: dots, a hover names)
      const far = rp >= NEAR_PX ? 10 : rp >= MID_PX ? 30 : 50;
      // a player finds his own figurine by its name however far out he is
      const distance = table.role === 'player' && e.d.own ? Math.min(far, 30) : far;
      // the GM sees every name up close and every dot far off; in between only the party's names, the rest dots: a
      // plate wider than its disc would cover the neighbours
      const mode = table.role === 'gm' && !(distance === 30 && !e.d.pc) ? 'all' : 'auto';
      const plain = plateLevel({ shown: true, active: false, pc: e.d.pc, own: firstNamed(e), distance, mode, labels: ctx.state.labels !== false });
      const worded = e.d.wounds ? e.d.wounds !== 'whole' : e.d.openHp === true && e.d.hp !== null;
      const wants = hide ? [] : [...(plain === 'name' ? ['name' as const] : []), ...(worded && (plain === 'name' || plain === 'dot') ? ['word' as const] : [])];
      const place = wants.length > 0 ? e.side : undefined;
      const level = active ? 'full' : plain === 'name' && place !== undefined && place.show !== 'name' ? 'dot' : plain;
      items.push({
        id: e.d.id, e, sy, r: rp, x: sx, wants, ...platePlace(sx, sy, rp, active ? over : null, place?.side === 'under'),
        distance: (f.screen.h - sy) / 40, level: hide ? 'off' : level, quiet: place?.show === 'bar',
      });
    }
    return items;
  };

  const offDraw = ctx.addDraw('tokens', (g, f) => {
    // before the discs: they say what the plates leave out
    placePlates(f);
    const held = state.drag && entries.get(state.drag.id);
    if (state.drag && held) drawLanding(g, f, state.drag.to, held.r);
    const goes = turnOf();
    if (goes !== held) drawTurn(g, f, goes);
    for (const e of inOrder(state, store.selection())) {
      if (e === held) drawDisc(g, f, e, e.x, e.z, 0.35, state.poses.get(e.d.id));
      else drawDisc(g, f, e, e.x + e.ox, e.z + e.oz, 1, state.poses.get(e.d.id));
    }
    const chosen = store.selection();
    ctx.coverPlaces([...entries.values()].filter((e) => !bare(e)).map((e) => {
      const [x, z] = placeOf(state, e);
      return { x, z, r: e.r, plate: e.d.id === chosen ? plates.size(chosen) : null };
    }));
    for (const fn of drawn) fn(f);
    toldOf = state.drag?.hand ?? null;
  });

  // the one in hand, over the rest: it alone goes with every move of the hand, they are drawn again only when it comes
  // over another cell. Below what is carried and the effects of this layer
  /** Where the hand was when what follows the figurines was last told of them. */
  let toldOf: Drag['hand'] | null = null;
  const offHeld = ctx.addDraw('over', (g, f) => {
    const held = state.drag && entries.get(state.drag.id);
    if (state.drag && held) {
      // lifted off the map: its shadow falls farther and softer
      const [sx, sy] = f.toScreen(state.drag.hand[0], state.drag.hand[1]);
      const r = held.r * f.view.scale;
      paintShadow(g, sx, sy + r * 0.2, r, 1.5, held.d.hidden ? 0.2 : 0.4);
      if (held === turnOf()) drawTurn(g, f, held);
      drawDisc(g, f, held, state.drag.hand[0], state.drag.hand[1], 0.92);
      if (toldOf !== state.drag.hand) for (const fn of drawn) fn(f);
      toldOf = state.drag.hand;
    }
  }, -1);

  // its way and read-out
  const offDragLine = ctx.addDraw('tools', (g, f) => {
    if (!state.drag?.moved) return;
    const [ax, ay] = f.toScreen(state.drag.from[0], state.drag.from[1]);
    const [bx, by] = f.toScreen(state.drag.to[0], state.drag.to[1]);
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = 2;
    g.setLineDash([6, 5]);
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
    g.stroke();
    g.setLineDash([]);
    const [hx, hy] = f.toScreen(state.drag.hand[0], state.drag.hand[1]);
    const text = moveLabel(state.drag.to[0] - state.drag.from[0], state.drag.to[1] - state.drag.from[1], ctx.map.grid.step, undefined, state.note?.way);
    g.font = '600 13px system-ui, sans-serif';
    const second = state.note?.text ?? '';
    const w = Math.max(g.measureText(text).width, second ? g.measureText(second).width : 0) + 14;
    const h = second ? 40 : 22;
    const tx = state.drag.touch ? clamp(hx - w / 2, 4, Math.max(4, f.screen.w - w - 4)) : hx + 18;
    const ty = state.drag.touch ? Math.max(4, hy - FINGER_PX - h) : hy - 26;
    g.fillStyle = 'rgba(14,16,17,0.88)';
    g.beginPath();
    g.roundRect(tx, ty, w, h, 11);
    g.fill();
    g.fillStyle = '#f2eee6';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, tx + 7, ty + 11.5);
    if (second) {
      g.fillStyle = state.note?.warn ? '#ffb84d' : '#bfe3ff';
      g.fillText(second, tx + 7, ty + 29.5);
    }
  });

  return [offDraw, offHeld, offDragLine];
}
