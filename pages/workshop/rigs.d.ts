// The rigs of the arena: tools/config.mjs (workshopRigsPlugin) makes this module from the scenes of WORKSHOP_RIGS.
declare module '@workshop/rigs' {
  import type { RigFactory } from '../../engine/table/figure/rig-contract.ts';
  export const rigs: Readonly<Record<string, RigFactory>>;
}
