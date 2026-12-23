import type { CompiledBlock } from '../../../shared/fx/compile.ts';
import type { Resolved } from '../../../shared/fx/types.ts';
import { area, dome } from './areas.ts';
import { aura, burst, light, particles } from './radial.ts';
import { shape } from './solids.ts';
import { beam, projectile, slash } from './travel.ts';
import type { BlockEnv2d, BlockFx2d } from './types.ts';

export type { BlockEnv2d, BlockFx2d } from './types.ts';

/** Use shared compiler parameters and instance timing; unsupported blocks stay with the caller's fallback. */
export function createWorldBlock2d(block: CompiledBlock, env: BlockEnv2d): BlockFx2d | null {
  if (block.off) return null;
  const p = block.p;
  switch (block.type) {
    case 'burst': return burst(env, p as unknown as Resolved<'burst'>);
    case 'aura': return aura(env, p as unknown as Resolved<'aura'>);
    case 'particles': return particles(env, p as unknown as Resolved<'particles'>);
    case 'light': return light(env, p as unknown as Resolved<'light'>);
    case 'projectile': return projectile(env, p as unknown as Resolved<'projectile'>);
    case 'beam': return beam(env, p as unknown as Resolved<'beam'>);
    case 'slash': return slash(env, p as unknown as Resolved<'slash'>);
    case 'area': return area(env, p as unknown as Resolved<'area'>);
    case 'dome': return dome(env, p as unknown as Resolved<'dome'>);
    case 'shape': return shape(env, p as unknown as Resolved<'shape'>);
    default: return null;
  }
}
