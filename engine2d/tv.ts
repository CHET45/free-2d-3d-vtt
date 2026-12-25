// The view of a flat map on a screen for a television: it glides after the party (engine/net/tv/follow.ts) with the map's
// own frames, slower than a press on a button does.

import type { TvCamera } from '../engine/net/tv/follow.ts';
import type { App2d } from './app.ts';
import { frameFlat, keepsFlat, wholeMap } from './tv-frame.ts';
import { blend, type View } from './view.ts';

const GLIDE_MS = 1_600;

export function tvCamera2d(ctx: App2d): TvCamera {
  let stop: (() => void) | null = null;
  const halt = (): void => {
    stop?.();
    stop = null;
  };
  function go(to: View, cut: boolean): void {
    halt();
    if (cut || ctx.device.reducedMotion) return ctx.setView(to);
    const from = ctx.view();
    let ms = 0;
    stop = ctx.addFrame((dt) => {
      ms += dt * 1000;
      const k = Math.min(1, ms / GLIDE_MS);
      ctx.setView(blend(from, to, k * k * (3 - 2 * k)));
      if (k < 1) return true;
      halt();
      return false;
    });
  }
  return {
    floorOf: (y) => ctx.floors.of(y),
    frame(points, floor, cut) {
      // another floor is another picture: there is nothing to glide over
      const other = ctx.floors.at() !== floor;
      if (other) ctx.floors.show(floor);
      const at = points.map((p): [number, number] => [p[0], p[2]]);
      if (!cut && !other && keepsFlat(ctx.view(), at, ctx.screen(), ctx.size)) return;
      go(frameFlat(at, ctx.screen(), ctx.size), cut || other);
    },
    whole: (cut) => go(wholeMap(ctx.screen(), ctx.size), cut),
    stop: halt,
  };
}
