// A flat map raised, on the table of a 3D page: the picture on the floor, the grid, the pencil's lines, the fog, the walls and the doors.
// The floors above it, each with all of that but the pencil's lines: storeys.ts.
// The figurines, the things, the effects and the panels are the 3D page's own; the server is the same for both views.

import * as THREE from 'three';
import { cellsOf, snapPoint } from '../../shared/map-cells.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { followOwn } from '../floors/follow.ts';
import { mountStairs } from '../floors/stairs.ts';
import { mountAbsent } from '../fog/absent.ts';
import { createMapSight } from '../fog/view.ts';
import { lookAtPoint } from '../net/marks.ts';
import { lookAtOwn } from '../net/own-figurine.ts';
import { mountViewSwitch } from '../net/view-switch.ts';
import { followMeasure } from '../settings/measure.ts';
import { mountHeight } from '../table/height.ts';
import { attachSketch3d } from '../table/sketch3d.ts';
import type { Table3D } from '../table/stage3d.ts';
import { tokenLayer } from '../table/tokens/attach.ts';
import { layPicture, makeGrid } from './floor.ts';
import { attachRaisedFog } from './fog.ts';
import { raiseFloors, type RaisedFloors } from './storeys.ts';

/** Once per page. `resync`: a new snapshot from the server (a reconnect). */
export function raiseMap(table: Table3D, page: ScenePage, o: { resync(): void; secretTip?: string }): RaisedFloors {
  const { ctx, store } = table;
  const { w, h } = page.size;
  const gm = table.role === 'gm';
  void layPicture(ctx, page);

  const lines = makeGrid(ctx, page);
  const gridOn = (): boolean => page.map.grid.show && store.settings().grid !== false;
  const showGrid = (): void => {
    lines.visible = gridOn();
    ctx.redraw();
  };
  store.on('settings', showGrid);

  const sight = createMapSight(table, w, h);
  const fog = attachRaisedFog(table, sight, page.size, o.resync);
  const raised = raiseFloors(table, page, sight, fog, { gridOn, secretTip: o.secretTip });
  const { floors } = raised;
  attachSketch3d(table, { ...page.size, y: () => floors.now().y });
  floors.onChange(() => ctx.redraw());
  mountStairs(table, {
    floors, look: (p) => lookAtPoint(ctx, new THREE.Vector3(...p)),
    ...(gm ? {} : { hidden: (x, z, floor) => (floor === null && fog.closed(x, z)) || sight.dark(x, z, floor) }),
  }, [sight.onChange, fog.onChange]);

  // a place's label over solid fog would tell what lies under it
  if (!gm) {
    const veil = (): void => ctx.veilPlaces((p) => {
      const on = raised.floorOf(p);
      return (on === null && fog.closed(p.target.x, p.target.z)) || sight.unknown(p.target.x, p.target.z, on);
    });
    fog.onChange(veil);
    veil();
    mountAbsent(table, sight);
    if (ctx.device.coarse) lookAtOwn(table);
    followOwn(table, floors, (p) => {
      if (!ctx.rig.isLocked()) lookAtPoint(ctx, new THREE.Vector3(...p), false);
    });
  }

  // the height of a figurine: its menu, and the ruler that ends on it where it is seen
  mountHeight(table);
  ctx.setFigureAt((x, y) => {
    const manager = tokenLayer(ctx)?.manager;
    const id = manager?.pick(x, y) ?? null;
    const h = id === null ? null : manager?.handle(id) ?? null;
    return h === null ? null : { id: h.id, p: h.feet(new THREE.Vector3(), false), lift: h.lift?.() ?? 0 };
  });

  followMeasure(table.store, page.map.grid, () => ctx.redraw());

  // a figurine lands in the middle of its cells; Alt, or the switch of a tablet, lets it stand anywhere
  let free = false;
  const canvas = ctx.renderer.domElement;
  for (const event of ['pointermove', 'pointerdown', 'pointerup'] as const) canvas.addEventListener(event, (e) => void (free = e.altKey || ctx.input.kept('alt')), { capture: true, passive: true });
  if (page.map.grid.snap) {
    table.slots.snapSpot = (look, x, z) => (free ? [x, z] : snapPoint(x, z, page.map.grid, cellsOf(look?.scale), w, h));
  }
  mountViewSwitch(table, true);
  return raised;
}
