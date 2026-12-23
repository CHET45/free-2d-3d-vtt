// A flat map raised, on the table of a 3D page: the picture on the floor, the grid, the pencil's lines, the fog, the walls and the doors.
// The figurines, the things, the effects and the panels are the 3D page's own; the server is the same for both views.

import { cellsOf, snapPoint } from '../../shared/map-cells.ts';
import { WALL_HIGH, type ScenePage } from '../../shared/map2d.ts';
import { mountAbsent } from '../fog/absent.ts';
import { createMapSight } from '../fog/view.ts';
import { lookAtOwn } from '../net/own-figurine.ts';
import { mountViewSwitch } from '../net/view-switch.ts';
import { attachSketch3d } from '../table/sketch3d.ts';
import type { Table3D } from '../table/stage3d.ts';
import { layPicture, makeGrid } from './floor.ts';
import { attachRaisedFog } from './fog.ts';
import { attachRaisedWalls } from './walls.ts';

/** Once per page. `resync`: a new snapshot from the server (a reconnect). */
export function raiseMap(table: Table3D, page: ScenePage, o: { resync(): void; secretTip?: string }): void {
  const { ctx, store } = table;
  const { w, h } = page.size;
  const gm = table.role === 'gm';
  void layPicture(ctx, page);

  const lines = makeGrid(ctx, page);
  const showGrid = (): void => {
    lines.visible = page.map.grid.show && store.settings().grid !== false;
    ctx.redraw();
  };
  store.on('settings', showGrid);

  const sight = createMapSight(table, w, h);
  const fog = attachRaisedFog(table, sight, page.size, o.resync);
  attachRaisedWalls(table, sight, fog, page.size, page.map.wallHeight ?? WALL_HIGH, o.secretTip);
  attachSketch3d(table, page.size);

  // a place's label over solid fog would tell what lies under it
  if (!gm) {
    const veil = (): void => ctx.veilPlaces((p) => fog.closed(p.target.x, p.target.z) || sight.unknown(p.target.x, p.target.z));
    fog.onChange(veil);
    veil();
    mountAbsent(table, sight);
    if (ctx.device.coarse) lookAtOwn(table);
  }

  // a figurine lands in the middle of its cells; Alt lets it stand anywhere
  let free = false;
  const canvas = ctx.renderer.domElement;
  for (const event of ['pointermove', 'pointerdown', 'pointerup'] as const) canvas.addEventListener(event, (e) => void (free = e.altKey), { capture: true, passive: true });
  if (page.map.grid.snap) {
    table.slots.snapSpot = (look, x, z) => (free ? [x, z] : snapPoint(x, z, page.map.grid, cellsOf(look?.scale), w, h));
  }
  mountViewSwitch(table, true);
}
