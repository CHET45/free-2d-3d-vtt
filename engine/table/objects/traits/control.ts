// «Управление игроков»: the player's buttons for an object he may move, turn, operate or dismiss (../control.ts), with
// the line of a thing «Созидание» made; the page hands the block in (made.ts `cardBlock`), since it knows the catalog.

import type { Id } from '../../../../shared/model.ts';
import type { Tpl } from '../../ui/view.ts';
import type { TraitCard } from './types.ts';

/** After the stash, as the card had them. */
export function controlCard(block: (id: Id) => Tpl): TraitCard {
  return { id: 'control', order: 70, block: (s) => block(s.id) };
}
