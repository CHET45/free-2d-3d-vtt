// The JJK parts of the object card on any page, 3D or 2D: «Созидание» with its catalog and the block of a thing it made,
// the stash of a technique, and the marks an aim reads off a thing. One call joins them (attachPackObjects of index.ts on
// the 3D page, engine2d/things.ts on a map); no three.js, no styles of a 3D page.

import type { Id } from '../../../../../shared/model.ts';
import type { Traited } from '../../../../../shared/objects/traits/read.ts';
import { castMarks } from '../../../../../shared/objects/traits/jjk/read.ts';
import type { TableHost } from '../../../host.ts';
import type { Table } from '../../../table.ts';
import type { Tpl } from '../../../ui/view.ts';
import { attachMade, type MadeLayer } from './made.ts';
import { attachStash } from './stash.ts';

export interface PackCards {
  /** The block of the player's card of a thing the pack knows of (a thing «Созидание» made), by card id. */
  cards: { control: (id: string) => Tpl };
  /** What an aim reads off a thing: whether it holds cursed energy, the server's rule (`castMarks`). */
  marks(o: Traited): { cursed: boolean };
  made: MadeLayer;
  dispose(): void;
}

export function attachPackCards<C extends TableHost>(table: Table<C>, layer: { select(id: Id | null): void }): PackCards {
  const made = attachMade(table, layer);
  // the stash's list asks before «Созидание»'s catalog would, for an ability that takes
  const stash = attachStash(table);
  return {
    cards: { control: (id) => made.cardBlock(id) },
    marks: castMarks,
    made,
    dispose() {
      stash.dispose();
      made.dispose();
    },
  };
}
