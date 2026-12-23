// «Ловушка» on the GM's object card: armed or gone off, and his note. The table decides
// nothing: notices.ts tells him who stepped on an armed one, and he disarms it here by hand.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, ObjectTrap } from '../../../shared/model.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { patchObject, textField } from './card-gm.ts';
import type { ObjectsCtx, Subject } from './card-gm.ts';
import { traitsOf } from './control-gm.ts';
import { t } from '../../../shared/i18n.ts';

/** «⋯ → Добавить поведение → Ловушка»: an armed trap without a note. */
export function giveTrap(ctx: ObjectsCtx, id: Id): Promise<void> {
  return patchObject(ctx, id, { traits: { trap: { armed: true, note: '' } } });
}

/** The row of the card: its state with «Взвести» / «Разрядить», the note and «Убрать ловушку»; nothing without a trap. */
export function trapRow(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  const one = traitsOf(ctx.table, s.id)?.trap;
  if (one == null) return nothing;
  const send = (trap: ObjectTrap | null) => void patchObject(ctx, s.id, { traits: { trap } });
  return html`<div class="og-trap" data-armed=${one.armed ? 'yes' : 'no'}>
    <div class="og-trap-head">
      <span class="og-trap-state">${t`Ловушка: ${one.armed ? t('взведена') : t('сработала')}`}</span>
      <button class="btn small og-trap-arm" type="button" ?disabled=${off}
        @click=${() => send({ armed: !one.armed, note: one.note })}>${one.armed ? t('Разрядить') : t('Взвести')}</button>
    </div>
    ${textField(t('Подсказка'), one.note, LIMITS.notes, (note) => send({ armed: one.armed, note }), { off })}
    <button class="btn small og-trap-off" type="button" ?disabled=${off} @click=${() => send(null)}>${t('Убрать ловушку')}</button>
  </div>`;
}
