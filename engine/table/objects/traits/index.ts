// The registry of the player's behaviour blocks of the object card; the GM's controls of
// the same behaviours are engine/gm/objects/traits/. A new block is a module here and a line below.

import type { Id } from '../../../../shared/model.ts';
import type { Tpl } from '../../ui/view.ts';
import { CONTAINER_CARD } from './container.ts';
import { controlCard } from './control.ts';
import type { TraitCard, TraitSubject } from './types.ts';

export type { TraitCard, TraitSubject } from './types.ts';

/** The blocks of a page, in their order; `control`: the player's rights block, where the page has one. */
export function playerTraitCards(o: { control?: (id: Id) => Tpl }): TraitCard[] {
  const cards: TraitCard[] = [CONTAINER_CARD];
  if (o.control) cards.push(controlCard(o.control));
  return cards.sort((a, b) => a.order - b.order);
}

export function traitBlocks(cards: readonly TraitCard[], s: TraitSubject): Tpl[] {
  return cards.map((c) => c.block(s));
}
