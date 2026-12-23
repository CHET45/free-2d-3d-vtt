// The JJK parts of the GM's object tools: what the pack's behaviours mean on the GM's
// card, the library and the adoption of a scene piece. The core joins them by a line each; until the server loads the
// code of a pack they live here, then the folder moves into the pack.

import { html, nothing } from 'lit-html';
import type { LibraryItem, Traits } from '../../../../../shared/model.ts';
import { priceOf, sizeOf } from '../../../../../shared/objects/traits/jjk/construct.ts';
import type { Tpl } from '../../../../table/ui/view.ts';
import { t } from '../../../../../shared/i18n.ts';

export { JJK_TRAIT_IDS } from '../../../../../shared/objects/traits/jjk/index.ts';

/** Whether a thing is made to be held, so its hand stays on the card: a thing of «Созидание», a thing that remembers. */
export function heldByPack(traits: Traits): boolean {
  return traits['jjk.made'] !== undefined || traits['jjk.memo'] !== undefined;
}

/** The price of a library item in the catalog of «Созидание», after its name in the library; nothing without one. */
export function priceTag(item: LibraryItem): Tpl | typeof nothing {
  return item.cost === undefined ? nothing : html` <span class="objlib-cost" title=${t`Цена в каталоге Созидания: сложность ${item.cost}, размер «${sizeOf(item).name}» +${sizeOf(item).extra}`}>${t`· ${priceOf(item)} ПЭ`}</span>`;
}

/** What a scene piece's declaration gives its record by the pack: the Core's memory and its hands, the mark «заряжен». */
export function adoptedTraits(def: { remember?: boolean; cursed?: boolean } | null | undefined, traits: Traits): void {
  if (def?.remember) {
    // a remembering thing (the Core) is the party's to move, turn and carry, as a migrated one is
    traits['jjk.memo'] = { marks: 0, past: [] };
    traits.portable = {};
    traits.control = { who: 'party', may: ['move', 'turn', 'carry'] };
  }
  if (def?.cursed) traits['jjk.cursed'] = {};
}
