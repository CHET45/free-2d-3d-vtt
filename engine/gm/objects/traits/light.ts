// «Свет»: a thing that lights the scene around it in 3D. Its row lights it and puts it out; «Настроить» gives its
// colour and how far it reaches.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../../shared/limits.ts';
import type { LightTone, ObjectLight } from '../../../../shared/model.ts';
import { choice, metres, numberField, patchObject } from '../card-gm.ts';
import { fitsTrait, traitsOf } from '../control-gm.ts';
import type { GmTraitCard } from './types.ts';
import { t } from '../../../../shared/i18n.ts';

/** A torch. */
export const LIGHT_DEFAULT: ObjectLight = { r: 9, tone: 'fire', on: true };
const TONES: ReadonlyArray<readonly [LightTone, string]> = [
  ['fire', t('Огонь')], ['lamp', t('Лампа')], ['pale', t('Холодный белый')], ['blue', t('Синий')], ['green', t('Зелёный')], ['violet', t('Фиолетовый')],
];

export const LIGHT_CARD: GmTraitCard = {
  id: 'light', title: t('Свет'), order: 75, badge: '💡',
  has: (ctx, s) => traitsOf(ctx.table, s.id)?.light != null,
  row(ctx, s, off) {
    const light = traitsOf(ctx.table, s.id)?.light;
    if (light == null) return html`${nothing}`;
    return html`<div class="og-states"><span class="og-state">${light.on ? t('Свет горит') : t('Свет погашен')}</span>
      <button class="btn small" type="button" data-act="light" ?disabled=${off}
        @click=${() => void patchObject(ctx, s.id, { traits: { light: { ...light, on: !light.on } } })}>${light.on ? t('Погасить') : t('Зажечь')}</button></div>`;
  },
  form(ctx, s, off) {
    const light = traitsOf(ctx.table, s.id)?.light;
    if (light == null) return html`${nothing}`;
    const set = (next: ObjectLight) => void patchObject(ctx, s.id, { traits: { light: next } });
    return html`<div class="og-grid">
      ${choice(t('Оттенок'), light.tone, TONES, (tone) => set({ ...light, tone }), off)}
      ${numberField(t('Светит на, м'), light.r, metres(LIMITS.lightRadius[0], LIMITS.lightRadius[1]), (r) => set({ ...light, r }), { off, name: 'light-r' })}
    </div>`;
  },
  add: (ctx, s) => (fitsTrait(s, 'light') ? () => void patchObject(ctx, s.id, { traits: { light: { ...LIGHT_DEFAULT } } }) : null),
  remove: (ctx, s) => void patchObject(ctx, s.id, { traits: { light: null } }),
  gives: (item) => item.traits?.light != null,
};
