// What a player sees past the walls (engine/fog/view.ts) on the flat map: painted under the fog drawn by hand, on the same
// layer. The GM sees the map whole, and with «Глазами игрока» what the characters of the players see, all together or
// those of one (gm/eyes.ts).

import { createMapSight, type MapSight } from '../../engine/fog/view.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';

/** Before the fog drawn by hand (0). */
const ORDER = -10;

/** `dark`, `doors` and `paint` are of the floor on the screen, and `unknown` unless it is told of which. */
export interface Sight2d extends MapSight {
  /** The GM's «Глазами игрока». */
  setEyes(on: boolean): void;
}

/** Once per page, before the fog drawn by hand. */
export function attachSight2d(table: Table<App2d>): Sight2d {
  const { ctx } = table;
  const gm = table.role === 'gm';
  const sight = createMapSight(table, ctx.size.w, ctx.size.h);
  let eyes = false;
  /** The whole darkness, put together before it goes over the layer. */
  let scratch: HTMLCanvasElement | null = null;

  const offDraw = ctx.addDraw('fog', (layer, f) => {
    if (!sight.walled() || (gm && (!eyes || ctx.editing()))) return;
    scratch ??= document.createElement('canvas');
    const g = scratch.getContext('2d');
    if (!g) return;
    if (scratch.width !== layer.canvas.width || scratch.height !== layer.canvas.height) {
      scratch.width = layer.canvas.width;
      scratch.height = layer.canvas.height;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, scratch.width, scratch.height);
    const [x0, y0] = f.toScreen(0, 0);
    g.setTransform(f.dpr, 0, 0, f.dpr, x0 * f.dpr, y0 * f.dpr);
    // a player's page has no figurine or thing out of sight to dim: the GM's has, and the bare picture goes over them
    sight.paint(g, f.view.scale, gm ? ctx.image : undefined, ctx.floors.now().id);
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.drawImage(scratch, 0, 0);
  }, ORDER);
  sight.onChange(() => ctx.markDirty('fog'));

  return {
    ...sight,
    dark: (x, z, floor = ctx.floors.now().id) => sight.dark(x, z, floor),
    unknown: (x, z, floor = ctx.floors.now().id) => sight.unknown(x, z, floor),
    doors: () => sight.doors().filter((d) => (d.floor ?? null) === ctx.floors.now().id),
    setEyes(on) {
      eyes = on;
      ctx.markDirty('fog');
    },
    dispose() {
      offDraw();
      sight.dispose();
    },
  };
}
