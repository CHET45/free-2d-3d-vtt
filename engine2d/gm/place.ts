// The 2D placing mode (`setPlacer` of engine/gm/table/place.ts gives it to the table): the GM puts a group of
// figurines on the map with one click. Discs in the group's colour follow the pointer, each on a cell of the grid
// (Alt: where the pointer is), the click hands their spots to whoever asked, Shift keeps the mode for another group,
// Escape leaves nothing behind.

import { clearWay } from '../../shared/walls.ts';
import type { Seg } from '../../shared/walls.ts';
import { LIMITS } from '../../shared/limits.ts';
import { freeSpot } from '../../shared/map-cells.ts';
import type { Vec3 } from '../../shared/model.ts';
import type { KnownWalls } from '../../shared/protocol.ts';
import type { InputMode } from '../../engine/input-core.ts';
import { PLACE_TOKEN_MODE, type PlaceRequest } from '../../engine/gm/table/place.ts';
import { clusterOffsets } from '../../engine/table/state/geometry.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import { cellsOf, clamp, discRadius, snapPoint } from '../tokens/geom.ts';
import { t } from '../../shared/i18n.ts';

/** The hint chip fades after 6 s; shown again sooner, it stays up while the mode lasts. */
const HINT_EVERY_MS = 4_000;
const BEHIND = '#ff5a5a';

/** The spots of a group around a map point: one cell apart, each on its cell unless `free`, inside the map. */
export function spotsAround(
  ctx: Pick<App2d, 'map' | 'size'>, x: number, z: number, count: number, cells: number, free: boolean,
): Array<[number, number]> {
  const step = ctx.map.grid.step;
  return clusterOffsets(count, step * cells).map(([dx, dz]) => {
    const px = x + dx;
    const pz = z + dz;
    if (free || !ctx.map.grid.snap) return [clamp(px, 0, ctx.size.w), clamp(pz, 0, ctx.size.h)];
    return snapPoint(px, pz, ctx.map.grid, cells, ctx.size.w, ctx.size.h);
  });
}

/** A figurine of an arrangement: from the spot under the pointer, metres, and how many cells it covers. */
export interface Arranged { x: number; z: number; cells: number }

/**
 * The spots of figurines that keep their places among themselves. By the edge of the map the whole group is moved in, whole
 * cells at a time, so that nobody is pushed onto another; each stands on its cell unless `free`. On cells of another size
 * than they were kept on two may want one: the second takes the nearest free one.
 */
export function arrangedSpots(ctx: Pick<App2d, 'map' | 'size'>, x: number, z: number, list: readonly Arranged[], free: boolean): Array<[number, number]> {
  const { grid } = ctx.map;
  const { w, h } = ctx.size;
  const loose = free || !grid.snap;
  if (!loose && list.length > 0) {
    // the one nearest to the pointer stands on its cell, the others from it
    const lead = list.reduce((a, b) => (Math.hypot(b.x, b.z) < Math.hypot(a.x, a.z) ? b : a));
    const [lx, lz] = snapPoint(x + lead.x, z + lead.z, grid, lead.cells, w, h);
    [x, z] = [lx - lead.x, lz - lead.z];
  }
  const inside = (at: number, of: (m: Arranged) => number, side: number): number => {
    const half = (m: Arranged): number => (loose ? 0 : (m.cells * grid.step) / 2);
    const whole = (d: number): number => (loose ? d : Math.ceil(d / grid.step - 1e-6) * grid.step);
    const lo = Math.min(...list.map((m) => at + of(m) - half(m)));
    const hi = Math.max(...list.map((m) => at + of(m) + half(m)));
    // a group wider than the map: from its near edge, and the far ones stop at the far edge
    return lo < 0 || hi - lo > side ? whole(-lo) : hi > side ? -whole(hi - side) : 0;
  };
  const [ax, az] = [x + inside(x, (m) => m.x, w), z + inside(z, (m) => m.z, h)];
  if (loose) return list.map((m) => [clamp(ax + m.x, 0, w), clamp(az + m.z, 0, h)]);
  const taken: Array<{ x: number; z: number; cells: number }> = [];
  return list.map(({ x: dx, z: dz, cells }) => {
    const apart = (px: number, pz: number): boolean => taken.every((q) => {
      const near = ((q.cells + cells) / 2) * grid.step - 1e-3;
      return Math.abs(q.x - px) >= near || Math.abs(q.z - pz) >= near;
    });
    const wanted = snapPoint(ax + dx, az + dz, grid, cells, w, h);
    const spot = apart(...wanted) ? wanted : freeSpot(...wanted, grid, cells, w, h, apart);
    taken.push({ x: spot[0], z: spot[1], cells });
    return spot;
  });
}

/** Enters the 'place-token' mode on a 2D map. One click places the whole group; Shift+click keeps the mode. */
export function startPlacing2d(table: Table<App2d>, req: PlaceRequest): void {
  const { ctx } = table;
  const count = Math.min(LIMITS.tokensPerAdd, Math.max(1, Math.round(req.count) || 1));
  const cells = cellsOf(req.look?.scale);
  const group = req.figures?.map((f) => ({ x: f.at[0], z: f.at[2], cells: cellsOf(f.look?.scale), color: f.look?.color ?? req.color }));
  /** The walls of the floor looked at, for a group: one of it may land behind them. */
  let walls: Seg[] = [];
  let wallsOf: string | null | undefined;
  const learnWalls = (): void => {
    const floor = ctx.floors.now().id;
    if (!group || wallsOf === floor) return;
    [walls, wallsOf] = [[], floor];
    void table.store.wire.request<KnownWalls>('walls:parts', floor === null ? {} : { floor }).then((a) => {
      if (!a.ok || wallsOf !== floor) return;
      for (let i = 0; i + 3 < a.walls.length; i += 4) walls.push({ ax: a.walls[i], az: a.walls[i + 1], bx: a.walls[i + 2], bz: a.walls[i + 3] });
      ctx.markDirty('tools');
    });
  };
  const instruction = t`Щёлкните по карте, куда поставить: ${req.title}. Alt — не по клеткам. Shift — поставить ещё. Esc — отмена`
    + (group ? `. ${t('Красный пунктир: фигурка окажется за стеной')}` : '');
  let pointer: { x: number; y: number; alt: boolean } | null = null;
  let hinted = performance.now();
  // Each click's commit waits for the one before: a second group of a new NPC must find the first one's character
  let queue: Promise<void> = Promise.resolve();

  const flash = (): void => {
    hinted = performance.now();
    ctx.ui.flashHint(instruction);
  };
  const spots = (px: number, py: number, alt: boolean): Array<[number, number]> => {
    const [x, z] = ctx.toMap(px, py);
    return group ? arrangedSpots(ctx, x, z, group, alt) : spotsAround(ctx, x, z, count, cells, alt);
  };

  const offDraw = ctx.addDraw('tools', (g, f) => {
    if (!pointer) return;
    learnWalls();
    const at = spots(pointer.x, pointer.y, pointer.alt);
    const lead = group ? at[group.reduce((best, m, i) => (Math.hypot(m.x, m.z) < Math.hypot(group[best].x, group[best].z) ? i : best), 0)] : at[0];
    at.forEach(([x, z], i) => {
      const color = group?.[i].color ?? req.color;
      const rp = Math.max(4, discRadius(group?.[i].cells ?? cells, ctx.map.grid.step) * f.view.scale);
      const [sx, sy] = f.toScreen(x, z);
      g.lineWidth = Math.max(2, rp * 0.13);
      g.globalAlpha = 0.35;
      g.fillStyle = color;
      g.beginPath();
      g.arc(sx, sy, rp, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 0.9;
      // behind a wall from the others: a dashed red rim
      const cut = walls.length > 0 && !clearWay(walls, lead[0], lead[1], x, z);
      g.strokeStyle = cut ? BEHIND : color;
      g.setLineDash(cut ? [rp * 0.5, rp * 0.3] : []);
      g.stroke();
    });
    g.setLineDash([]);
    g.globalAlpha = 1;
  });
  const hintTimer = window.setInterval(() => {
    if (performance.now() - hinted >= HINT_EVERY_MS) flash();
  }, 1000);

  const mode: InputMode = {
    id: PLACE_TOKEN_MODE,
    bodyClass: 'placing',
    cursor: 'crosshair',
    hover(p) {
      pointer = { x: p.x, y: p.y, alt: p.alt };
      ctx.markDirty('tools');
      return { tip: req.title, cursor: 'crosshair' };
    },
    click(p) {
      const points: Vec3[] = spots(p.x, p.y, p.alt).map(([x, z]) => [x, ctx.floors.now().y, z]);
      queue = queue
        .then(() => req.commit(points))
        .catch((err: unknown) => {
          // the next group still goes out; the failure is reported like any uncaught one
          queueMicrotask(() => {
            throw err;
          });
        });
      if (!p.shift) ctx.input.leave(PLACE_TOKEN_MODE);
      return true;
    },
    exit() {
      offDraw();
      window.clearInterval(hintTimer);
      pointer = null;
      // the chip would go on asking for a click that nothing hears any more
      const chip = ctx.ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === instruction) chip.classList.remove('show');
      ctx.markDirty('tools');
    },
  };
  ctx.input.enter(mode);
  flash();
}
