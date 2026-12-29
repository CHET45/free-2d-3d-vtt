// The one block an ability made from nothing begins with. Until the game master touches it, it goes where the ability
// aims: a glow round the caster or round the target, or a mark on the ground.

import type { TargetSpec } from '../ability.ts';
import type { SaveOp } from '../protocol/abilities.ts';
import type { FxSpec } from './types.ts';

export type StarterBlock = { type: 'aura' | 'area'; id: 'block-1'; sfx: 'whoosh'; on?: 'target'; shape?: 'circle' };

/** Where the beginning of an animation stands for an aim. */
export function starterBlock({ kind, area }: TargetSpec): StarterBlock {
  const own = { id: 'block-1', sfx: 'whoosh' } as const;
  if (area) return { type: 'area', ...own };
  if (kind === 'point') return { type: 'area', ...own, shape: 'circle' };
  return { type: 'aura', ...own, ...(kind === 'token' ? { on: 'target' } : {}) };
}

/** The changes that take the untouched beginning to a new aim; none when the animation is the game master's own already. */
export function starterOps(fx: FxSpec, was: TargetSpec, now: TargetSpec): SaveOp[] {
  const block = fx.blocks.length === 1 ? (fx.blocks[0] as unknown as Record<string, unknown>) : null;
  const same = (b: StarterBlock): boolean => {
    const entries = Object.entries(b);
    return block !== null && Object.keys(block).length === entries.length && entries.every(([key, v]) => block[key] === v);
  };
  // one made before the glow followed the aim still has the first one
  if (!same(starterBlock(was)) && !same(starterBlock({ kind: 'self' }))) return [];
  const next = starterBlock(now);
  const ops: SaveOp[] = [];
  for (const key of ['on', 'shape'] as const) if (block![key] !== undefined && next[key] === undefined) ops.push({ path: `/fx/blocks/0/${key}`, remove: true });
  for (const key of ['type', 'on', 'shape'] as const) if (next[key] !== undefined && block![key] !== next[key]) ops.push({ path: `/fx/blocks/0/${key}`, value: next[key] });
  return ops;
}
