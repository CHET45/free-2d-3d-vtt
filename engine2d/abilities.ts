// The abilities of a 2D page in one call: the aim from above (aim.ts), the casts on the server's clock with the 2D
// effects and the auto-view (fx/runtime.ts), wired to the table through the control both clients share
// (engine/table/ability-control.ts): the hotbar's click, the choice of how much to spend, the cast's dice, the sound.

import { mountAbilityControl } from '../engine/table/ability-control.ts';
import { attachCasting, type Casting } from '../engine/table/casts.ts';
import type { Table } from '../engine/table/table.ts';
import type { App2d } from './app.ts';
import { createAiming2d, type Aiming2d } from './aim.ts';
import { runFx2dForm } from './fx/form.ts';
import { createLasting2d, lastingOf2d, type Lasting2d } from './fx/lasting.ts';
import { createFx2d, type BlockMaker2d, type Fx2d } from './fx/runtime.ts';
import { DEFAULT_MAKERS_2D } from './fx/makers.ts';
import type { Things2d } from './things.ts';
import type { TokenLayer2d } from './tokens/layer.ts';

export interface Abilities2d {
  readonly fx: Fx2d;
  readonly aiming: Aiming2d;
  readonly casting: Casting;
  /** What real casts left on the figurines, drawn by the code twins (fx/lasting.ts). */
  readonly lasting: Lasting2d;
  dispose(): void;
}

/** Once per page, after the token layer and the things. `makers`: the 2D blocks this build draws. */
export function attachAbilities2d(table: Table<App2d>, tokens: TokenLayer2d, things: Pick<Things2d, 'thing' | 'aimable'> | null = null, makers: readonly BlockMaker2d[] = DEFAULT_MAKERS_2D): Abilities2d {
  const lasting = createLasting2d({ ctx: table.ctx, tokens, clock: table.clock });
  const fx = createFx2d({ ctx: table.ctx, tokens, clock: table.clock, makers, beforeFrame: () => lasting.refresh() });
  const aiming = createAiming2d(table, tokens, things ? { pickThing: (x, y) => things.thing(x, y), things: () => things.aimable() } : {});
  const casting = attachCasting({ wire: table.store.wire, fx, clock: table.clock, toast: table.toast, name: (id) => table.store.ability(id)?.name ?? id, gm: table.role === 'gm' });
  const control = mountAbilityControl(table, { aiming, casting, audio: fx.audio });
  const feedLasting = (): void => lasting.set(lastingOf2d(table.store.tokens()));
  const offTokens = table.store.on('tokens', feedLasting);
  feedLasting();
  let disposed = false;
  // a debug page shows what played: `__fx2d.recent()`, `.live()`, `.aim()`, `.hold(t)`, `.replay(id)`
  if (new URLSearchParams(location.search).has('debug')) {
    (window as unknown as { __fx2d?: unknown }).__fx2d = {
      recent: () => fx.recent(),
      live: () => fx.live(),
      aim: () => aiming.active(),
      hold: (t: number | null) => fx.hold(t),
      replay: (id: string) => fx.replay(id),
      lasting: () => lasting.info(),
    };
  }
  // ?fx=<id>&t=<event>: a dry cast held at a moment, for a screenshot (the GM page)
  runFx2dForm(table, fx, tokens);
  return {
    fx,
    aiming,
    casting,
    lasting,
    dispose() {
      if (disposed) return;
      disposed = true;
      offTokens();
      lasting.dispose();
      control.dispose();
      aiming.dispose();
      casting.dispose();
      fx.dispose();
    },
  };
}
