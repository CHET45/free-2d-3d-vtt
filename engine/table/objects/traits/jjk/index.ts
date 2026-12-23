// The JJK parts of the objects on a page: «Созидание» and its catalog, the stash of a
// technique, the chip of the Core's memory. engine/table/objects/attach.ts joins them by one call; until the server
// loads the code of a pack they live here, then the folder moves into the pack.

// the chip's sheet here, not in memo-chip.ts, which tests import without a page
import './memo-chip.css';
import type { Table3D as Table } from '../../../stage3d.ts';
import type { ObjectLayerCore } from '../../layer.ts';
import type { Tpl } from '../../../ui/view.ts';
import { attachPackCards } from './cards.ts';
import { mountMemoChip } from './memo-chip.ts';

/** What the pack adds to the object layer of a page. */
export interface PackObjects {
  /** The block of the player's card of a thing the pack knows of (a thing «Созидание» made), by card id. */
  cards: { control: (id: string) => Tpl };
  /** `window.__objects` members under `?debug`. */
  debug: Record<string, unknown>;
  dispose(): void;
}

export { handPicked } from './held.ts';

/** Called once by attachObjects, after the layer and before the card. */
export function attachPackObjects(table: Table, core: ObjectLayerCore): PackObjects {
  const pack = attachPackCards(table, core);
  // the Core's holder, marks and memory on every page
  const chip = mountMemoChip(table);
  return {
    cards: pack.cards,
    debug: { made: pack.made },
    dispose() {
      chip();
      pack.dispose();
    },
  };
}
