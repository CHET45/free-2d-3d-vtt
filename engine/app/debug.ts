// What a page opened with `?debug` puts on `window`: the scene, the graphics settings, the map parts; and the measuring
// tools of engine/perf and engine/shell.

import type { Loop } from '../loop.ts';
import { installPerf } from '../perf/install.ts';
import { openQualitySettings } from '../settings/panel.ts';
import { installShellDebug } from '../shell/debug.ts';
import type { SunShadows } from '../world/sun-shadows.ts';
import type { AppContext } from './context.ts';
import type { Pace } from './pace.ts';
import type { View } from './view.ts';

export function installDebug(ctx: AppContext, { shadows, broken, loop, view, pace }: { shadows: SunShadows; broken: string[]; loop: Loop; view: View; pace: Pace }): void {
  const { quality, parts, renderer, scene, rig, built } = ctx;
  Object.assign(window, {
    __scene: { renderer, scene, rig, built, ctx, shadows, broken },
    __quality: {
      get: () => quality.get(),
      chosen: () => quality.chosen(),
      lowered: () => quality.lowered(),
      info: () => quality.info(),
      choose: quality.choose,
      set: quality.set,
      auto: quality.auto,
      probe: (delayMs = 0) => pace.probe(delayMs),
      probing: () => pace.probing(),
      open: () => openQualitySettings(ctx),
      /** false: a shadow pass on every drawn frame, as before the cache (before/after measurements). */
      shadowCache: (on: boolean) => loop.setShadowCache(on),
      governor: {
        /** On or off on this debug page (off by default here; the player's switch is `quality.setGovernor`). */
        on: (v: boolean) => pace.govern(v),
        level: () => pace.level(),
        /** Feeds one animation frame by hand (a hidden pane has none): its timestamp and whether it was drawn. */
        frame: (time: number, drawn: boolean) => pace.frame(time, drawn),
      },
    },
    __parts: {
      list: () => parts.list(),
      shown: () => parts.shownIds(),
      members: (id: string) => parts.members(id),
      /** Decides the parts for the camera as it is now (a hidden page draws no frame). */
      update: view.updateParts,
      detail: () => ({ ...view.detail() }),
      decor: view.decorModes,
    },
  });
  installPerf(ctx);
  // the hit audit of the HUD and rectangles for an acceptance record, on both pages
  installShellDebug(ctx.ui.hud);
}
