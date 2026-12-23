// The levels of a scene by the height of their floors, pure.

/** What stands this far under a level's floor is on it still, metres, unless the level says otherwise (`LevelDef.slack`). */
export const LEVEL_SLACK = 1;

export interface LevelHeight { def: { y: number; slack?: number } }

/** The least height that is on the level. `lift`: where the scene's origin stands. */
export const levelFrom = (l: LevelHeight, lift = 0): number => l.def.y + lift - (l.def.slack ?? LEVEL_SLACK);

/** The place in the list, the lowest level first, of the level a height is on. */
export function levelAt(levels: readonly LevelHeight[], y: number, lift = 0): number {
  let at = 0;
  for (let i = 1; i < levels.length; i++) if (y >= levelFrom(levels[i], lift)) at = i;
  return at;
}
