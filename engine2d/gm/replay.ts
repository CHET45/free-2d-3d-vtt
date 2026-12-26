// The replay on a flat scene (engine/gm/replay/run.ts): the discs of the figurines, the abilities with their 2D effects,
// the round and the fog drawn by hand as it was at each moment. The things of the map and its zones stay out, as on a 3D
// scene: the recording does not hold them.

import { startReplay } from '../../engine/gm/replay/run.ts';
import { attachRound } from '../../engine/table/round.ts';
import { createTable } from '../../engine/table/table.ts';
import { attachAbilities2d } from '../abilities.ts';
import { stage2d, type App2d } from '../app.ts';
import { attachFloors2d } from '../floors.ts';
import { attachFog2d } from '../fog/layer.ts';
import { attachSight2d } from '../fog/sight.ts';
import { attachTokenHud2d } from '../tokens/hud.ts';
import { attachTokens2d } from '../tokens/layer.ts';

export function attachReplay2d(ctx: App2d, scene: string, session: string): void {
  void startReplay(ctx, session, {
    scene,
    mount(on, wire, o) {
      const table = createTable(on, wire, { role: 'gm', ...o, lobby: false, stage: stage2d(on) });
      attachFloors2d(table);
      const tokens = attachTokens2d(table);
      attachTokenHud2d(table, tokens);
      attachAbilities2d(table, tokens);
      attachRound(table);
      const fog = attachFog2d(table, tokens, { sight: attachSight2d(table), resync() {} });
      return { eyes: (player) => fog.setEyes(player), bar: (px) => on.keepAbove(px) };
    },
  });
}
