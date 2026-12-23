// The rigs this scene offers to the engine, by the id a figurine's look names. Public: in the players' bundle. The GM's
// buttons and names for them are in gm.ts (`g.rigs`).

import type { RigFactory } from '../../../engine/table/figure/rig-contract.ts';
import { createPuppet } from './puppet.ts';

export const rigs: Readonly<Record<string, RigFactory>> = { puppet: createPuppet };
