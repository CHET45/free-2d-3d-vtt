// What a player sees past the walls (engine/fog/view.ts) on the flat map: painted under the fog drawn by hand, on the same
// layer. The GM sees the map whole, and with «Глазами игрока» what the characters of the players see, all together or
// those of one (gm/eyes.ts).

import { createMapSight, type MapSight } from '../../engine/fog/view.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import type { TokenLayer2d } from '../tokens/layer.ts';

/** Before the fog drawn by hand (0), and the first of all on the layer. */
const ORDER = -10;
/** A figurine wider than a cell is seen by a part of it; its shadow reaches a little past its disc. */
const WIDE = 1.1;
const SHADOW = 1.35;

/** `dark`, `doors` and `paint` are of the floor on the screen, and `unknown` unless it is told of which. */
export interface Sight2d extends MapSight {
  /** The GM's «Глазами игрока». */
  setEyes(on: boolean): void;
}

/** Once per page, before the fog drawn by hand. */
export function attachSight2d(table: Table<App2d>, tokens?: Pick<TokenLayer2d, 'ids' | 'visual' | 'onDraw'>): Sight2d {
  const { ctx } = table;
  const gm = table.role === 'gm';
  const sight = createMapSight(table, ctx.size.w, ctx.size.h);
  let eyes = false;
  /** The large figurines on a player's page: what of one is out of sight must not shine through where only the memory shows. */
  const large = (): Array<{ x: number; z: number; r: number }> => (gm || !tokens || !sight.walled() ? [] : tokens.ids().flatMap((id) => {
    const v = tokens.visual(id);
    return v && v.radius * 2 > ctx.map.grid.step * WIDE ? [{ x: v.x, z: v.z, r: v.radius * SHADOW }] : [];
  }));
  let stood = '[]';
  const offDraw = ctx.addDraw('fog', (g, f) => {
    if (!sight.walled() || (gm && (!eyes || ctx.editing()))) return;
    // the first on its layer: the darkness is put together right there
    g.translate(...f.toScreen(0, 0));
    // a player's page has no figurine or thing out of sight to dim: the GM's has, and the bare picture goes over them
    const k = f.view.scale;
    const floor = ctx.floors.now().id;
    sight.flat(g, k, gm ? ctx.image : undefined, floor);
    // nor a part of one, but of a large figurine that stands half behind a wall: the picture goes over that part alone
    const wide = large();
    if (wide.length === 0) return;
    g.save();
    g.beginPath();
    for (const { x, z, r } of wide) {
      g.moveTo((x + r) * k, z * k);
      g.arc(x * k, z * k, r * k, 0, Math.PI * 2);
    }
    g.clip();
    g.clearRect(-1, -1, ctx.size.w * k + 2, ctx.size.h * k + 2);
    sight.flat(g, k, ctx.image, floor);
    g.restore();
  }, ORDER);
  const offTokens = tokens?.onDraw(() => {
    const now = JSON.stringify(large());
    if (now === stood) return;
    stood = now;
    ctx.markDirty('fog');
  });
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
      offTokens?.();
      sight.dispose();
    },
  };
}
