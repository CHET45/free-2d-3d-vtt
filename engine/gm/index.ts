// Everything a scene's gm.ts needs. Never import this from scene.ts: the build refuses it.
export { defineGm } from './define';
export type { GmBuilder, GmCard, RevealDef, TrapDef } from './define';
export { GM_COLORS, dashed, glow, patch, pin, ring, rod } from './draw';
