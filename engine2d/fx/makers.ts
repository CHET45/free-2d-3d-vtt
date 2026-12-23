import { createWorldBlock2d } from './blocks/index.ts';
import { createActorBlock2d } from './actors/index.ts';
import type { BlockMaker2d } from './runtime.ts';

const WORLD = new Set(['burst', 'aura', 'particles', 'light', 'projectile', 'beam', 'slash', 'area', 'dome', 'shape']);
const ACTOR = new Set(['strike', 'react']);
export const SCREEN_TYPES_2D = new Set(['text', 'banner', 'flash', 'shake', 'grade']);
export const DEFAULT_MAKERS_2D: readonly BlockMaker2d[] = [
  { supports: (type) => WORLD.has(type), create: createWorldBlock2d },
  { supports: (type) => ACTOR.has(type), create: createActorBlock2d },
];

/** Motion needs base anchors; following world/screen anchors are resolved after this pass. */
export const posesFirst2d = (type: string): boolean => ACTOR.has(type) || type === 'code';
