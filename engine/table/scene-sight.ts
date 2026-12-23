// The walls of the scene as this page's hints see them: the static triangles that block sight (engine/sight.ts, the
// same parts the fog of war uses), indexed once on first use and kept for the page. The ring of a figurine's speed stops
// at them and the cover of a target is read against them. Things of `b.object` and their doors are not in it; nothing
// is sent anywhere.

import type { AppContext } from '../app.ts';
import { sightParts } from '../sight.ts';
import { createSightCore, type SightCore } from '../../shared/sight/sight.ts';
import { firstHitT, indexTriangles } from '../../shared/sight/tris.ts';

export interface SceneWalls {
  /** Is the segment a→b clear of every wall? */
  clear(a: readonly [number, number, number], b: readonly [number, number, number]): boolean;
  /** Metres from `a` along the segment to `b` to the first wall, or Infinity when it is clear. */
  hit(a: readonly [number, number, number], b: readonly [number, number, number]): number;
}

const cache = new WeakMap<AppContext, SceneWalls | null>();

/** The walls of this page's scene, made on the first call; null when the scene has none or they cannot be read. */
export function sceneWalls(ctx: AppContext): SceneWalls | null {
  if (cache.has(ctx)) return cache.get(ctx) ?? null;
  let walls: SceneWalls | null = null;
  try {
    const parts = sightParts(ctx.scene, ctx.built);
    let n = 0;
    for (const p of parts) n += p.tris.length;
    if (n > 0) {
      const all = new Float32Array(n);
      let at = 0;
      for (const p of parts) {
        all.set(p.tris, at);
        at += p.tris.length;
      }
      const index = indexTriangles(all);
      const core: SightCore = createSightCore(index);
      walls = {
        clear: (a, b) => core.clear([a[0], a[1], a[2]], [b[0], b[1], b[2]]),
        hit(a, b) {
          const t = firstHitT(index, a[0], a[1], a[2], b[0], b[1], b[2]);
          return t < 0 ? Infinity : t * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        },
      };
    }
  } catch (e) {
    console.warn('hints: the walls of the scene could not be read', e);
    walls = null;
  }
  cache.set(ctx, walls);
  return walls;
}
