// The replay on a 3D scene: the 3D figurines, abilities and rounds on the wire of run.ts.

import type { AppContext } from '../../app.ts';
import { attachAbilities } from '../../table/abilities.ts';
import { stage3d } from '../../table/stage3d.ts';
import { createTable } from '../../table/table.ts';
import { attachTokens } from '../../table/tokens/attach.ts';
import { attachTurns } from '../../table/turns.ts';
import { startReplay } from './run.ts';

declare const __SCENE_ID__: string;

export function attachReplay(session: string): (ctx: AppContext) => void {
  return (ctx) => void startReplay(ctx, session, {
    scene: __SCENE_ID__,
    mount(on, wire, o) {
      const table = createTable(on, wire, { role: 'gm', ...o, lobby: false, stage: stage3d(on) });
      attachTokens(table);
      attachAbilities(table);
      attachTurns(table);
    },
  });
}
