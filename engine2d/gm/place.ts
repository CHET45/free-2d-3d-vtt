// The 2D placing mode (`setPlacer` of engine/gm/table/place.ts gives it to the table): the GM puts a group of
// figurines on the map with one click. Discs in the group's colour follow the pointer, each on a cell of the grid
// (Alt: where the pointer is), the click hands their spots to whoever asked, Shift keeps the mode for another group,
// Escape leaves nothing behind.

import { LIMITS } from '../../shared/limits.ts';
import type { Vec3 } from '../../shared/model.ts';
import type { InputMode } from '../../engine/input-core.ts';
import { PLACE_TOKEN_MODE, type PlaceRequest } from '../../engine/gm/table/place.ts';
import { clusterOffsets } from '../../engine/table/state/geometry.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import { cellsOf, clamp, discRadius, snapPoint } from '../tokens/geom.ts';
import { t } from '../../shared/i18n.ts';

/** The hint chip fades after 6 s; shown again sooner, it stays up while the mode lasts. */
const HINT_EVERY_MS = 4_000;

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

/** Enters the 'place-token' mode on a 2D map. One click places the whole group; Shift+click keeps the mode. */
export function startPlacing2d(table: Table<App2d>, req: PlaceRequest): void {
  const { ctx } = table;
  const count = Math.min(LIMITS.tokensPerAdd, Math.max(1, Math.round(req.count) || 1));
  const cells = cellsOf(req.look?.scale);
  const r = discRadius(cells, ctx.map.grid.step);
  const instruction = t`Щёлкните по карте, куда поставить: ${req.title}. Alt — не по клеткам. Shift — поставить ещё. Esc — отмена`;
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
    return spotsAround(ctx, x, z, count, cells, alt);
  };

  const offDraw = ctx.addDraw('tools', (g, f) => {
    if (!pointer) return;
    const rp = Math.max(4, r * f.view.scale);
    g.lineWidth = Math.max(2, rp * 0.13);
    for (const [x, z] of spots(pointer.x, pointer.y, pointer.alt)) {
      const [sx, sy] = f.toScreen(x, z);
      g.globalAlpha = 0.35;
      g.fillStyle = req.color;
      g.beginPath();
      g.arc(sx, sy, rp, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 0.9;
      g.strokeStyle = req.color;
      g.stroke();
    }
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
