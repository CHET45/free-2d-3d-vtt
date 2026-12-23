import type { CompiledBlock } from '../../../shared/fx/compile.ts';
import type { Resolved } from '../../../shared/fx/types.ts';
import type { BlockEnv2d, BlockFx2d } from '../blocks/types.ts';
import { react } from './react.ts';
import { strike } from './strike.ts';

export type { BlockEnv2d, BlockFx2d } from '../blocks/types.ts';

/** Build once per compiled instance; the caller owns timing, token rendering and fallback blocks. */
export function createActorBlock2d(block: CompiledBlock, env: BlockEnv2d): BlockFx2d | null {
  if (block.off) return null;
  switch (block.type) {
    case 'strike': return strike(env, block.p as unknown as Resolved<'strike'>);
    case 'react': return react(env, block.p as unknown as Resolved<'react'>);
    default: return null;
  }
}
