// The player's block of one behaviour in the object card: what a person at the table sees of
// it and may do with it. The GM's own controls are engine/gm/objects/traits/, which public code never imports.

import type { Id } from '../../../../shared/model.ts';
import type { ObjectCard } from '../../state/objects.ts';
import type { Tpl } from '../../ui/view.ts';

/** The object the card is drawn for: its id and what the page may show of it. */
export interface TraitSubject {
  id: Id;
  card: ObjectCard;
}

export interface TraitCard {
  /** The behaviour's id of the plan: `container`, `control`, … */
  id: string;
  /** Where its block stands in the card. */
  order: number;
  /** Its block; nothing when the object has no such behaviour or the viewer may not see it. */
  block(s: TraitSubject): Tpl;
}
