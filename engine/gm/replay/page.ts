// The replay on a 3D scene: the 3D figurines, abilities and rounds on the wire of run.ts.

import type { AppContext } from '../../app.ts';
import { attachAbilities } from '../../table/abilities.ts';
import { stage3d } from '../../table/stage3d.ts';
import type { Table3D } from '../../table/stage3d.ts';
import { createTable } from '../../table/table.ts';
import { attachTokens } from '../../table/tokens/attach.ts';
import { attachTurns } from '../../table/turns.ts';
import { startReplay } from './run.ts';

declare const __SCENE_ID__: string;

/** @param extra what the page of this scene adds to any table of it, before the figurines: the storeys of a level */
export function attachReplay(session: string, extra?: (table: Table3D) => unknown): (ctx: AppContext) => void {
  return (ctx) => void startReplay(ctx, session, {
    scene: __SCENE_ID__,
    mount(on, wire, o) {
      const table = createTable(on, wire, { role: 'gm', ...o, lobby: false, stage: stage3d(on) });
      extra?.(table);
      attachTokens(table);
      attachAbilities(table);
      attachTurns(table);
    },
  });
}
