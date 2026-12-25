// Several figurines of a 2D map in the GM's hand at once: Shift+click adds one or takes it out, a frame drawn with Shift
// takes all inside it (on a tablet «Несколько фигурок» holds the Shift, engine/gm/touch.ts). Dragging one of them takes the others along. Which ones they are and their menu are common with
// 3D (engine/gm/table/figure-group.ts). While the hand moves only the figurine in it is streamed; the others follow on
// this screen and are sent where they land.

import { createFigureGroup, GROUP_ORDER, inFrame, wayInside } from '../../engine/gm/table/figure-group.ts';
import type { Spot } from '../../engine/gm/table/figure-group.ts';
import type { Table } from '../../engine/table/table.ts';
import type { MapGrid } from '../../shared/map2d.ts';
import type { Id } from '../../shared/model.ts';
import type { App2d } from '../app.ts';
import { cellsOf, facingOf, snapPoint } from '../tokens/geom.ts';
import type { TokenLayer2d, TokenPose2d } from '../tokens/layer.ts';

const FRAME_COLOR = '#ffd36b';

export interface Member extends Spot { cells: number }

/**
 * Where the group lands when it is moved by (dx, dz): each figurine by the same way, shortened for all alike at the edge
 * of the map (`w` × `h` metres), so that they keep their order; on its cell unless `free`.
 */
export function groupSpots(
  group: readonly Member[], dx: number, dz: number, grid: Pick<MapGrid, 'step' | 'offset'>, w: number, h: number, free: boolean,
): Map<Id, [number, number]> {
  const [ex, ez] = wayInside(group, dx, dz, w, h);
  return new Map(group.map((m) => [m.id, free ? [m.x + ex, m.z + ez] : snapPoint(m.x + ex, m.z + ez, grid, m.cells, w, h)]));
}

export interface Group2d {
  ids(): Id[];
  dispose(): void;
}

export function mountGroup2d(table: Table<App2d>, tokens: TokenLayer2d): Group2d {
  const { ctx, store } = table;
  const group = createFigureGroup(table, (ids) => tokens.mark('group', ids, FRAME_COLOR));
  let frame: { a: [number, number]; b: [number, number] } | null = null;
  /** The others of the group are on their way behind the one in hand: their landings are not another drag. */
  let landing = false;

  const members = (): Member[] => group.ids().flatMap((id) => {
    const t = store.token(id);
    // those left on another floor stay where they are
    return t && tokens.at(id) ? [{ id, x: t.p[0], z: t.p[2], cells: cellsOf(store.charOf(id)?.look.scale) }] : [];
  });
  /** Where the others go while `lead` is taken from `from` to `to`; the cells are kept when the hand keeps them. */
  function followers(lead: Id, from: readonly [number, number], to: readonly [number, number]): Map<Id, [number, number]> {
    const own = cellsOf(store.charOf(lead)?.look.scale);
    const { grid } = ctx.map;
    const [sx, sz] = snapPoint(to[0], to[1], grid, own, ctx.size.w, ctx.size.h);
    const free = !grid.snap || Math.hypot(sx - to[0], sz - to[1]) > 1e-6;
    return groupSpots(members().filter((m) => m.id !== lead), to[0] - from[0], to[1] - from[1], grid, ctx.size.w, ctx.size.h, free);
  }

  const follow = (): void => {
    const lead = tokens.held();
    const to = lead === null ? null : tokens.at(lead);
    const from = tokens.heldFrom();
    if (lead === null || !to || !from || !group.many() || !group.has(lead)) return tokens.setPoses(new Map(), 'group');
    const poses = new Map<Id, TokenPose2d>();
    for (const [id, [x, z]] of followers(lead, from, to)) {
      const at = tokens.rest(id);
      if (at) poses.set(id, { dx: x - at[0], dz: z - at[1], turn: 0, scale: 1, alpha: 1, chrome: true });
    }
    tokens.setPoses(poses, 'group');
  };

  const offs: Array<() => void> = [
    ctx.input.layer({
      down(p) {
        if (!p.shift || p.button !== 0) return null;
        const a = ctx.toMap(p.x, p.y);
        const id = tokens.pick(p.x, p.y, !p.mouse);
        return {
          cursor: 'crosshair',
          move(q) {
            frame = { a, b: ctx.toMap(q.x, q.y) };
            ctx.markDirty('tools');
          },
          end(_q, how) {
            const drawn = frame;
            frame = null;
            ctx.markDirty('tools');
            if (how === 'tap' && id !== null) group.toggle(id);
            if (how !== 'drop' || !drawn) return;
            const all = tokens.ids().flatMap((t) => {
              const at = tokens.at(t);
              return at ? [{ id: t, x: at[0], z: at[1] }] : [];
            });
            const found = inFrame(all, drawn.a, drawn.b);
            if (found.length > 0) group.add(found);
          },
        };
      },
      // a click past the figurines lets the group go; one on a figurine is the layer below's
      click(p) {
        if (!p.shift && tokens.pick(p.x, p.y, !p.mouse) === null) group.clear();
        return false;
      },
    }, GROUP_ORDER),
    ctx.addDraw('tools', (g, f) => {
      if (!frame) return;
      const [x0, y0] = f.toScreen(...frame.a);
      const [x1, y1] = f.toScreen(...frame.b);
      g.fillStyle = 'rgba(255,211,107,0.12)';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = FRAME_COLOR;
      g.lineWidth = 1.5;
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }),
    tokens.onDraw(follow),
    tokens.onDrop((lead, p, from) => {
      if (landing || !group.many() || !group.has(lead)) return;
      landing = true;
      // each glides to its cell from where it is drawn beside the hand
      const shown = new Map(group.ids().map((id) => [id, tokens.visual(id)]));
      tokens.setPoses(new Map(), 'group');
      try {
        for (const [id, [x, z]] of followers(lead, from, [p[0], p[2]])) {
          const t = store.token(id);
          if (t) tokens.land(id, x, z, facingOf(x - t.p[0], z - t.p[2], t.ry), shown.get(id) ?? undefined);
        }
      } finally {
        landing = false;
      }
    }),
  ];
  return {
    ids: group.ids,
    dispose() {
      for (const off of offs.splice(0).reverse()) off();
      group.dispose();
      tokens.setPoses(new Map(), 'group');
    },
  };
}
