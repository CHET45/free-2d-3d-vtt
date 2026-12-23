// «Тайник» on the GM's object card: what lies inside, written by the GM; players read it on
// the object's card only once he shows it (shared/objects/traits/container.ts).

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, ObjectContainer } from '../../../shared/model.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { patchObject, textField } from './card-gm.ts';
import type { ObjectsCtx, Subject } from './card-gm.ts';
import { traitsOf } from './control-gm.ts';
import { t } from '../../../shared/i18n.ts';

/** «⋯ → Добавить поведение → Тайник»: an empty stash the card then fills. */
export function giveContainer(ctx: ObjectsCtx, id: Id): Promise<void> {
  return patchObject(ctx, id, { traits: { container: { inside: '' } } });
}

const value = (inside: string, shown: boolean): ObjectContainer => (shown ? { inside, shown: true } : { inside });

/** The row of the card: «Внутри», «Показать игрокам» and «Убрать тайник»; nothing without a stash. */
export function containerRow(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  const c = traitsOf(ctx.table, s.id)?.container;
  if (c == null) return nothing;
  const send = (container: ObjectContainer | null) => void patchObject(ctx, s.id, { traits: { container } });
  const shown = c.shown === true;
  return html`<div class="og-stash" data-shown=${shown ? 'yes' : 'no'}>
    <span class="og-stash-title">${t('Тайник')}</span>
    ${textField(t('Внутри'), c.inside, LIMITS.notes, (inside) => send(value(inside, shown)), { off, area: 4 })}
    <label class="gm-check"><input type="checkbox" .checked=${shown} ?disabled=${off}
      @change=${(e: Event) => send(value(c.inside, (e.target as HTMLInputElement).checked))}> ${t('Показать игрокам')}</label>
    <button class="btn small og-stash-off" type="button" ?disabled=${off} @click=${() => send(null)}>${t('Убрать тайник')}</button>
  </div>`;
}
