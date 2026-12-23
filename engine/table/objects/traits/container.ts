// «Тайник»: what lies inside, under «Внутри», once the GM shows it to players (the view carries `inside` only then).

import { html, nothing } from 'lit-html';
import { noteView } from '../note-view.ts';
import type { TraitCard } from './types.ts';

export const CONTAINER_CARD: TraitCard = {
  id: 'container', order: 60,
  block: ({ card }) => (card.inside
    ? html`<div class="obj-card-inside"><h4 class="obj-card-inside-head">Внутри</h4>${noteView(card.inside, 'obj-card-note')}</div>`
    : nothing),
};
