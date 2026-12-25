// The auras of the figurines on a 2D map (engine/table/auras.ts): a soft disc with a rim under them and under the fog,
// so that no more of one is seen than of the map. It goes where its figurine is drawn, in a hand and on its way too.

import { auraRings } from '../../engine/table/auras.ts';
import type { AuraRing } from '../../engine/table/auras.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import type { TokenLayer2d } from './layer.ts';

const FILL = 0.14;
const RIM = 0.75;

export function attachAuras2d(table: Table<App2d>, tokens: Pick<TokenLayer2d, 'visual' | 'onDraw'>): () => void {
  const { ctx, store } = table;
  let rings: AuraRing[] = [];
  /** Where they were drawn last. */
  let drawn = '';
  const where = (): string => rings.map(({ id }) => {
    const v = tokens.visual(id);
    return v ? `${v.x},${v.z},${v.alpha}` : '';
  }).join('|');
  const sync = (): void => {
    if (rings.length === 0 && ![...store.tokens()].some((x) => x.aura)) return;
    rings = auraRings(store.tokens());
    ctx.markDirty('under');
  };
  const offs = [
    // over the zones, under the ring of speed
    ctx.addDraw('under', (g, f) => {
      drawn = where();
      for (const { id, r, color, secret } of rings) {
        const v = tokens.visual(id);
        if (!v || v.alpha <= 0) continue;
        const [x, y] = f.toScreen(v.x, v.z);
        g.beginPath();
        g.arc(x, y, r * f.view.scale, 0, Math.PI * 2);
        g.fillStyle = g.strokeStyle = color;
        g.globalAlpha = FILL * v.alpha;
        g.fill();
        g.globalAlpha = RIM * v.alpha;
        g.lineWidth = 2;
        g.setLineDash(secret ? [8, 6] : []);
        g.stroke();
      }
      g.setLineDash([]);
      g.globalAlpha = 1;
    }, 12),
    tokens.onDraw(() => {
      if (rings.length > 0 && where() !== drawn) ctx.markDirty('under');
    }),
    store.on('tokens', sync),
  ];
  sync();
  return () => {
    for (const off of offs) off();
    ctx.markDirty('under');
  };
}
