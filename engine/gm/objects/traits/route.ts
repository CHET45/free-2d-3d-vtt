// «Остановки» (the old field stops): the stop the object stands at or goes to, and a button per stop. Only a scene's
// file declares them.

import { html } from 'lit-html';
import { nothing } from 'lit-html';
import type { Vec3 } from '../../../../shared/model.ts';
import { stopAt } from '../../../../shared/objects/motion.ts';
import { moveToStop, stopsOf } from '../card-gm.ts';
import type { GmTraitCard } from './types.ts';
import { t } from '../../../../shared/i18n.ts';

export const ROUTE_CARD: GmTraitCard = {
  id: 'route', title: t('Остановки'), order: 30, badge: '⇄',
  has: (ctx, s) => stopsOf(ctx, s.id) !== null,
  row(ctx, s, off) {
    const stops = stopsOf(ctx, s.id);
    if (stops === null) return nothing;
    const o = ctx.table.store.object(s.id);
    const pose = o !== undefined && o.view === 'gm' ? { p: o.p, ry: o.ry } : { p: [0, 0, 0] as Vec3, ry: 0 };
    const here = stopAt({ ...pose, traits: { route: { stops } } });
    return html`<div class="og-stops" data-stop=${here?.id ?? ''}>
      <span class="og-stop">${t`Остановка: ${here?.label ?? t('между остановками')}`}</span>
      ${stops.map((st) => html`<button class="btn small og-stop-btn" type="button" data-stop=${st.id}
        aria-pressed=${st.id === here?.id ? 'true' : 'false'} ?disabled=${off || s.orphan || s.gone || s.destroyed || st.id === here?.id}
        @click=${() => void moveToStop(ctx, s.id, st.id)}>${st.label}</button>`)}
    </div>`;
  },
};
