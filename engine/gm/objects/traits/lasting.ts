// «Раунды» (the old field rounds): the counter of a zone, «2 из 3 р.» or «∞», with «−», «+» and «∞». Every zone has
// it; the server ends a zone whose rounds run out.

import { html, nothing } from 'lit-html';
import { patchObject, roundsLabel, roundsLess, roundsMore } from '../card-gm.ts';
import type { GmTraitCard } from './types.ts';
import { t } from '../../../../shared/i18n.ts';

export const LASTING_CARD: GmTraitCard = {
  id: 'lasting', title: t('Раунды'), order: 90, badge: '⏳',
  has: (_ctx, s) => s.body.kind === 'zone',
  row(ctx, s, off) {
    if (s.body.kind !== 'zone') return nothing;
    const r = s.rounds;
    const less = roundsLess(r);
    const more = roundsMore(r);
    const rounds = (v: { left: number; of: number } | null) => void patchObject(ctx, s.id, { traits: { lasting: v } });
    return html`<div class="og-rounds">
      <button class="icon-btn small" type="button" aria-label=${t('Убавить раунд')} ?disabled=${off || less === undefined}
        @click=${() => less !== undefined && rounds(less)}>−</button>
      <span class="og-rounds-n">${roundsLabel(r)}</span>
      <button class="icon-btn small" type="button" aria-label=${t('Прибавить раунд')} ?disabled=${off || more === undefined}
        @click=${() => more !== undefined && rounds(more)}>+</button>
      <button class="btn og-endless" type="button" aria-pressed=${r === null ? 'true' : 'false'} ?disabled=${off}
        @click=${() => rounds(null)}>∞</button>
    </div>`;
  },
  gives: (item) => item.body.kind === 'zone' && item.rounds !== null,
  // a zone that lasts for ever needs no word in the list
  chip: (_ctx, s) => (s.body.kind === 'zone' && s.rounds !== null ? roundsLabel(s.rounds) : null),
};
