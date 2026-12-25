// The fight by rounds on one 3D page (no turns, no initiative, players act freely): the one round bar
// (round.ts, common to both clients) with its toast of a new round, the chips of lasting
// effects under the figurines (lasting-chips.ts), the ring of a figurine's speed (speed-ring.ts), the auras that go with
// them (auras3d.ts), the numbers of hit points over the figurines (hp-floats.ts). One call per page, after
// attachTokens and, where it exists, attachAbilities.

import { attachAuras3d } from './auras3d.ts';
import { attachLastingChips } from './lasting-chips.ts';
import { attachHpFloats } from './hp-floats.ts';
import { attachRound, type RoundOptions } from './round.ts';
import { attachSpeedRing } from './speed-ring.ts';
import type { Table3D as Table } from './stage3d.ts';

export type TurnsOptions = RoundOptions;
export interface TurnsLayer { refresh(): void; dispose(): void }

export function attachTurns(table: Table, o: TurnsOptions = {}): TurnsLayer {
  const round = attachRound(table, o);
  const chips = attachLastingChips(table);
  const auras = attachAuras3d(table);
  const ring = attachSpeedRing(table);
  const floats = attachHpFloats(table);
  return {
    refresh() {
      round.refresh();
      chips.refresh();
    },
    dispose() {
      round.dispose();
      chips.dispose();
      auras?.();
      ring?.dispose();
      floats?.dispose();
    },
  };
}
