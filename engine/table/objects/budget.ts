// What the objects of one page may cost the renderer: when a shape counts as heavy, and how many draw calls and
// triangles the model objects of a page may take before the rest are drawn as their stand-in boxes. Kept in one
// place so that a later measurement changes one file.

import { LIMITS } from '../../../shared/limits.ts';
import type { Id } from '../../../shared/model.ts';

/** A shape with more vertices than this goes into the heavy batch of its level and kind. */
export const HEAVY_VERTS = 2000;

/** The sum over the model objects a weak device draws as models. */
export const MODEL_BUDGET_WEAK = Object.freeze({ draws: 48, triangles: 2 * LIMITS.glbTris.player });
/** The same elsewhere: four times both. */
export const MODEL_BUDGET = Object.freeze({ draws: 4 * MODEL_BUDGET_WEAK.draws, triangles: 4 * MODEL_BUDGET_WEAK.triangles });

export interface ModelCost {
  id: Id;
  since: number;
  /** Counts of the loaded template; null while it loads or after it failed, which takes nothing from the budget. */
  stats: { drawCalls: number; triangles: number } | null;
}

/**
 * The model objects drawn as models: in the order of `since` (then id), each loaded template is added while the sums
 * stay within the budget; the first one that does not fit and everything after it are drawn as stand-in boxes, so a
 * newer model never takes the place of an older one.
 */
export function modelsWithin(items: readonly ModelCost[], weak: boolean): Set<Id> {
  const cap = weak ? MODEL_BUDGET_WEAK : MODEL_BUDGET;
  const ordered = [...items].sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Set<Id>();
  let draws = 0;
  let triangles = 0;
  for (const m of ordered) {
    if (m.stats === null) continue;
    if (draws + m.stats.drawCalls > cap.draws || triangles + m.stats.triangles > cap.triangles) break;
    draws += m.stats.drawCalls;
    triangles += m.stats.triangles;
    out.add(m.id);
  }
  return out;
}
