import type { CompiledBlock } from '../../../shared/fx/compile.ts';
import type { ResolvedCode } from '../../../shared/fx/types.ts';
import { contour } from './contour.ts';
import { dance } from './dance.ts';
import { gateRing } from './gate-ring.ts';
import { handgun } from './handgun.ts';
import { inkPortal } from './ink-portal.ts';
import { spectralClaw } from './spectral-claw.ts';
import type { CodeEnv2d, CodeFx2d } from './types.ts';

export type { CodeEnv2d, CodeFx2d, Figure2d, Frame2d, Paint2d, Point2d, Pose2d } from './types.ts';
export { paintCodeFx2d } from './paint.ts';

/** The block must come from the shared compiler. The caller handles repeats, targets, timing and audio. */
export function createCodeFx2d(block: CompiledBlock, env: CodeEnv2d): CodeFx2d | null {
  if (block.off || block.type !== 'code' || !block.code) return null;
  const { effect, p } = block.code;
  switch (effect) {
    case 'contour': return contour(env, p as unknown as ResolvedCode<'contour'>);
    case 'dance': return dance(env, p as unknown as ResolvedCode<'dance'>);
    case 'gate-ring': return gateRing(env, p as unknown as ResolvedCode<'gate-ring'>);
    case 'handgun': return handgun(env, p as unknown as ResolvedCode<'handgun'>);
    case 'ink-portal': return inkPortal(env, p as unknown as ResolvedCode<'ink-portal'>);
    case 'spectral-claw': return spectralClaw(env, p as unknown as ResolvedCode<'spectral-claw'>);
    default: return null;
  }
}
