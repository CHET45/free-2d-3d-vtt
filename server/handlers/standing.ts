// Where the figurines of a player stand, for the question whether another one of his may have walked from there.

import type { Id, Vec3 } from '../../shared/model.ts';
import { owns, tokenHidden } from '../../shared/view.ts';
import type { Actor } from '../../shared/view.ts';
import { point } from '../chronicle.ts';
import type { InHand } from '../drags.ts';
import type { World } from '../world.ts';

/** The player's figurines he gets, one in a hand where the hand took it. */
export function standing(w: World, a: Actor, dragFrom: Pick<InHand, 'get'>): Array<{ id: Id; p: Vec3 }> {
  return [...w.tokens()].filter((t) => {
    const c = w.char(t.char);
    return c !== undefined && owns(a, c) && !tokenHidden(w, a, t);
  }).map((t) => ({ id: t.id, p: dragFrom.get(t.id)?.from ?? point(t.p) }));
}
