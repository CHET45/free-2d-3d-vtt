// «Свой эффект» (the old field aura): a zone look on a disc around the base of a thing. «Добавить поведение» gives a
// haze; «Настроить» tunes its look, radius and height.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../../shared/limits.ts';
import type { Aura } from '../../../../shared/model.ts';
import { AURA_DEFAULT, PATTERNS, ZONE_BODIES, choice, metres, numberField, patchObject } from '../card-gm.ts';
import type { GmTraitCard } from './types.ts';
import { t } from '../../../../shared/i18n.ts';

const SIZE = LIMITS.zoneSize;

export const AURA_CARD: GmTraitCard = {
  id: 'aura', title: t('Свой эффект'), order: 80, badge: '✨',
  has: (_ctx, s) => s.aura !== null,
  form(ctx, s, off) {
    const a = s.aura;
    if (a === null) return nothing;
    const set = (aura: Aura) => void patchObject(ctx, s.id, { traits: { aura } });
    return html`<div class="og-grid">
      ${choice(t('Вид'), a.look.body, ZONE_BODIES, (body) => set({ ...a, look: { ...a.look, body } }), off)}
      ${choice(t('Узор'), a.look.pattern, PATTERNS, (pattern) => set({ ...a, look: { ...a.look, pattern } }), off)}
      ${numberField(t('Радиус, м'), a.r, metres(SIZE[0], SIZE[1]), (r) => set({ ...a, r }), { off, name: 'aura-r' })}
      ${numberField(t('Высота, м'), a.h, metres(LIMITS.zoneHeight[0], LIMITS.zoneHeight[1]), (h) => set({ ...a, h }), { off, name: 'aura-h' })}
    </div>`;
  },
  // a thing of its own body; a zone is an effect already, a side of a room has none
  add: (ctx, s) => (s.aura === null && (s.kind === 'placed' || s.kind === 'thing')
    ? () => void patchObject(ctx, s.id, { traits: { aura: { ...AURA_DEFAULT, look: { ...AURA_DEFAULT.look, body: 'haze' } } } })
    : null),
  remove: (ctx, s) => void patchObject(ctx, s.id, { traits: { aura: null } }),
  gives: (item) => item.aura !== null,
};
