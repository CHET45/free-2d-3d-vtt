// Where the drawings of things hang in the scene, by level: the things one may walk on in the group of the level itself,
// where the page looks for floors, all others in groups of this layer, shown with their level.

import * as THREE from 'three';
import type { AppContext } from '../../app.ts';
import { levelAt, levelFrom } from '../../levels.ts';
import { WALKED } from '../../surfaces.ts';

export type Groups = ReturnType<typeof createGroups>;

export function createGroups(ctx: AppContext) {
  const { origin } = ctx.built;
  // the lowest first; the floors of a raised map come into the list while the page runs
  const { levels } = ctx.built;
  const root = new THREE.Group();
  root.name = 'objects';
  root.position.copy(origin);
  ctx.scene.add(root);
  const loose = new Map<string, THREE.Group>();
  const walkers = new Map<string, THREE.Group>();
  const shownLevel = (level: string): boolean => ctx.shownAt(levelFrom(levels.find((l) => l.def.id === level) ?? levels[0], origin.y));
  return {
    /** What hangs on no level: the marks on the ground. In the frame of the scene's origin, as every group here. */
    root,
    /** The level a height is on. */
    levelFor: (y: number): string => levels[levelAt(levels, y, origin.y)].def.id,
    of(level: string, walk: boolean): THREE.Group {
      const map = walk ? walkers : loose;
      let g = map.get(level);
      if (!g) {
        g = new THREE.Group();
        g.name = walk ? 'objects-walk' : `objects-${level}`;
        g.userData[WALKED] = walk;
        if (!walk) {
          g.visible = shownLevel(level);
          root.add(g);
        }
        map.set(level, g);
      }
      // a floor told of again has another group
      if (walk) (levels.find((l) => l.def.id === level) ?? levels[0]).group.add(g);
      return g;
    },
    /** After a level switch. */
    refresh(): void {
      for (const [level, g] of loose) g.visible = shownLevel(level);
    },
    /** Every group of this layer, for who looks at the scene without it. */
    all: (): THREE.Group[] => [root, ...walkers.values()],
    dispose(): void {
      for (const g of walkers.values()) g.removeFromParent();
      root.removeFromParent();
    },
  };
}
