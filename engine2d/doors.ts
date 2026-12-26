// The doors in the walls of the map: a bar across the doorway while closed, turned aside while open. A click opens or
// closes one: the GM any, a player one his character stands by (the server says no otherwise, and why). A player's page
// knows the doors his characters see; what is behind the wall comes with the next view (fog/sight.ts).

import type { DoorView } from '../shared/protocol.ts';
import { gapTo, openLeaves } from '../shared/walls.ts';
import type { Table } from '../engine/table/table.ts';
import { refusalText } from '../engine/table/ui/errors.ts';
import type { App2d } from './app.ts';
import type { Sight2d } from './fog/sight.ts';
import type { TokenLayer2d } from './tokens/layer.ts';
import { t } from '../shared/i18n.ts';

/**
 * Under the figurines (100), over the things (90): a bar is thin, what lies in the doorway is picked beside it. One who
 * stands at the door is asked first and leaves it what is nearer to the door than to his rim (`TokenLayer2d.yieldTo`).
 */
const INPUT_ORDER = 95;
/** How near the doorway or the bar of an open door a click takes it, CSS pixels. */
const PICK_PX = 9;
const PICK_TOUCH_PX = 16;
const WOOD = '#d79a4e';
/** A door the GM alone opens. */
const KEPT = '#b07ad0';

/**
 * @param covered whether the fog drawn by hand lies over a point of the map
 * @param secretTip the GM's words over a closed secret door
 */
export function attachDoors2d(table: Table<App2d>, sight: Sight2d, tokens: Pick<TokenLayer2d, 'yieldTo'>, covered: (x: number, z: number) => boolean, secretTip?: string): () => void {
  const { ctx, store } = table;
  const gm = table.role === 'gm';

  /** The door at a screen point and how far from it the point is, metres. */
  const near = (px: number, py: number): { door: DoorView; gap: number } | null => {
    if (ctx.editing()) return null;
    const [x, z] = ctx.toMap(px, py);
    const slack = (ctx.device.coarse ? PICK_TOUCH_PX : PICK_PX) / ctx.view().scale;
    let best: { door: DoorView; gap: number } | null = null;
    for (const d of sight.doors()) {
      const gap = Math.min(...[d, ...(d.open ? openLeaves(d) : [])].map(({ a, b }) => gapTo({ ax: a[0], az: a[1], bx: b[0], bz: b[1] }, x, z)));
      if (gap > (best?.gap ?? slack) || (!gm && covered((d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2))) continue;
      best = { door: d, gap };
    }
    return best;
  };
  const at = (px: number, py: number): DoorView | null => near(px, py)?.door ?? null;
  const turn = (d: DoorView): void => {
    void store.wire.request('door:set', { id: d.id, open: !d.open }).then((r) => {
      if (!r.ok) ctx.ui.flashHint(refusalText(r));
    });
  };
  tokens.yieldTo((px, py) => {
    const by = near(px, py);
    return by && { gap: by.gap, tap: by.door.gm && !gm ? null : () => turn(by.door) };
  });

  const offs = [
    sight.onChange(() => ctx.markDirty('over')),
    ctx.addDraw('over', (g, f) => {
      if (ctx.editing()) return;
      const k = f.view.scale;
      const wide = Math.min(9, Math.max(4, 0.16 * k));
      g.lineCap = 'round';
      const line = (a: readonly [number, number], b: readonly [number, number], width: number, color: string): void => {
        const [x0, y0] = f.toScreen(a[0], a[1]);
        const [x1, y1] = f.toScreen(b[0], b[1]);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.lineWidth = width;
        g.strokeStyle = color;
        g.stroke();
      };
      for (const d of sight.doors()) {
        const color = d.gm ? KEPT : WOOD;
        if (d.open) {
          g.setLineDash([2, 6]);
          line(d.a, d.b, 2, 'rgba(255,255,255,0.55)');
          g.setLineDash([]);
        }
        g.globalAlpha = d.open ? 0.75 : 1;
        for (const bar of d.open ? openLeaves(d) : [d]) {
          line(bar.a, bar.b, wide + 3, 'rgba(16,14,11,0.9)');
          // a broken bar: the players see a wall here
          if (d.secret && !d.open) g.setLineDash([wide, wide * 1.8]);
          line(bar.a, bar.b, wide, color);
          g.setLineDash([]);
        }
        g.globalAlpha = 1;
      }
    }, 2),
    ctx.input.layer({
      hover(p) {
        const d = at(p.x, p.y);
        if (!d) return null;
        if (d.gm && !gm) return { tip: t('Дверь: открывает ведущий') };
        return { tip: secretTip && d.secret && !d.open ? secretTip : d.open ? t('Закрыть дверь') : t('Открыть дверь'), cursor: 'pointer' };
      },
      click(p) {
        const d = at(p.x, p.y);
        if (!d) return false;
        turn(d);
        return true;
      },
    }, INPUT_ORDER),
  ];
  return () => {
    for (const off of offs) off();
  };
}
