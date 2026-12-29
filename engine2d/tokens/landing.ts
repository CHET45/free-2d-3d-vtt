// Where a figurine a player asks for at a spot of the map stands: in its cell where the map holds them, clear of whoever
// is on the same floor.

import type { Vec3 } from '../../shared/model.ts';
import type { CharView } from '../../shared/view.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import { cellsOf, clamp, freeSpot } from './geom.ts';

export function landing2d({ ctx, store }: Pick<Table<App2d>, 'ctx' | 'store'>, char: CharView, [x, y, z]: Vec3): Vec3 {
  const { grid } = ctx.map;
  const { w, h } = ctx.size;
  const cells = cellsOf(char.look.scale);
  const floor = ctx.floors.of(y);
  const there = store.tokens().filter((k) => ctx.floors.of(k.p[1]) === floor).map((k) => ({ p: k.p, cells: cellsOf(store.charOf(k.id)?.look.scale) }));
  const free = (px: number, pz: number): boolean => there.every((q) => {
    const near = ((q.cells + cells) / 2) * grid.step - 1e-3;
    return Math.abs(q.p[0] - px) >= near || Math.abs(q.p[2] - pz) >= near;
  });
  if (!grid.snap && free(x, z)) return [clamp(x, 0, w), y, clamp(z, 0, h)];
  const at = freeSpot(x, z, grid, cells, w, h, free);
  return [at[0], y, at[1]];
}
