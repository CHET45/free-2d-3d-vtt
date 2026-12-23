// «Хиты» (the old fields hpMax, hp, tough, shatter): the stepper on the card, the maximum and the durability in
// «Настроить». The card draws it before its buttons, as the line a GM reads first in a fight.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../../shared/limits.ts';
import { parseNumber } from '../../../table/state/parse.ts';
import { checkBox, hpInput, hpPatch, numberField, patchObject, stepHp, subjectOf } from '../card-gm.ts';
import type { GmTraitCard } from './types.ts';
import { t } from '../../../../shared/i18n.ts';

const stepOf = (e: MouseEvent): number => (e.shiftKey ? 5 : 1);

export const HP_CARD: GmTraitCard = {
  id: 'hp', title: t('Хиты'), order: 10, badge: '♥',
  // while «Добавить поведение → Хиты» waits for the maximum, its part of «Настроить» is open
  has: (ctx, s) => s.hpMax > 0 || ctx.ui.adding === `${s.id}:hp`,
  row(ctx, s, off) {
    if (s.hpMax <= 0) return nothing;
    return html`<div class="og-hp"><span class="stepper og-stepper">
        <button class="icon-btn small" type="button" aria-label=${t('Убавить')} ?disabled=${off} @click=${(e: MouseEvent) => void stepHp(ctx, s.id, -stepOf(e))}>−</button>
        ${hpInput(ctx, s, off)}
        <button class="icon-btn small" type="button" aria-label=${t('Прибавить')} ?disabled=${off} @click=${(e: MouseEvent) => void stepHp(ctx, s.id, stepOf(e))}>+</button>
      </span><span class="og-max">/ ${s.hpMax}</span>
      ${s.tough !== 0 ? html`<span class="og-tough">${t`прочность ${s.tough}`}</span>` : nothing}
    </div>`;
  },
  form(ctx, s, off) {
    const id = s.id;
    const latest = () => subjectOf(ctx, id) ?? s;
    return html`<div class="og-grid">
        ${numberField(t('Максимум хитов'), s.hpMax, (t) => parseNumber(t, latest().hpMax, { min: LIMITS.hpMax[0], max: LIMITS.hpMax[1] }),
          (hpMax) => void patchObject(ctx, id, hpPatch(latest(), { hpMax })), { off, name: 'hpMax', format: String, focus: () => {
            if (ctx.ui.focusMax !== id) return false;
            ctx.ui.focusMax = null;
            return true;
          } })}
        ${numberField(t('Прочность объекта'), s.tough, (t) => parseNumber(t, latest().tough, { min: LIMITS.tough[0], max: LIMITS.tough[1] }),
          (tough) => void patchObject(ctx, id, hpPatch(latest(), { tough })), { off, name: 'tough', format: String })}
      </div>
      <div class="og-checks">${checkBox(t('Ломается на нуле хитов'), s.shatter, (shatter) => void patchObject(ctx, id, hpPatch(latest(), { shatter })), off)}</div>`;
  },
  add: (ctx, s) => (s.hpMax > 0 || s.body.kind === 'zone' ? null : () => {
    ctx.layer.select(s.id);
    ctx.ui.sheet = s.id;
    ctx.ui.focusMax = s.id;
    ctx.ui.adding = `${s.id}:hp`;
    ctx.refresh();
  }),
  gives: (item) => item.hp > 0,
  remove(ctx, s) {
    if (ctx.ui.adding === `${s.id}:hp`) ctx.ui.adding = null;
    if (s.hpMax > 0) void patchObject(ctx, s.id, { traits: { hp: null } });
    else ctx.refresh();
  },
};
