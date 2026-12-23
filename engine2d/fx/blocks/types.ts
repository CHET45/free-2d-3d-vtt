import type { ResolvedArea } from '../../../shared/fx/geometry.ts';
import type { CodeEnv2d, CodeFx2d } from '../code/types.ts';

/** Host-supplied state for a compiled world-block instance. All spatial values have SI units. */
export interface BlockEnv2d extends CodeEnv2d {
  /** Shared resolved aim geometry from the cast; never recomputed by the renderer. */
  area?: ResolvedArea | null;
  /** Latched cast aim direction, independent of any block's anchor centre. Used for ground/aim slash orientation. */
  forward?: { x: number; z: number };
  /** Instance.r and Instance.f, for alternating bends on fan-out/repeat. */
  repeatIndex?: number;
  targetIndex?: number;
}

export type BlockFx2d = CodeFx2d;
