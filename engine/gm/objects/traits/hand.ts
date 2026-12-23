// «В руке»: a thing made to be held (made by «Созидание», the Core that remembers its holders) keeps «Отдать»,
// «Положить» and «Бросить» on the card; for other things the same three are in «⋯». Each starts the GM's aim.

import { html, nothing } from 'lit-html';
import { aimHand, handy, heldThing } from '../card-gm.ts';
import type { HandHow } from '../hand.ts';
import type { GmTraitCard } from './types.ts';

export const HAND_CARD: GmTraitCard = {
  id: 'hand', title: 'В руке', order: 40, badge: '✋',
  has: (ctx, s) => handy(s) && heldThing(ctx, s.id),
  row(ctx, s, off) {
    if (!handy(s) || !heldThing(ctx, s.id)) return nothing;
    const aim = (how: HandHow) => () => aimHand(ctx, s.id, how);
    return html`<div class="og-hand">
      <button class="btn small og-give" type="button" ?disabled=${off} @click=${aim('give')}>Отдать</button>
      <button class="btn small og-place" type="button" ?disabled=${off} @click=${aim('place')}>Положить</button>
      <button class="btn small og-throw" type="button" ?disabled=${off} @click=${aim('throw')}>Бросить</button>
    </div>`;
  },
};
