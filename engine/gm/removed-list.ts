// «Удалённые» under a list of the GM's: what was deleted and can be brought back (server/store/backups.ts `removed`).

import { html, nothing } from 'lit-html';
import { locale, t } from '../../shared/i18n.ts';
import type { RemovedItem } from '../../shared/protocol.ts';
import type { Tpl } from '../table/ui/view.ts';

const when = (ms: number): string => new Date(ms).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });

/** `off`: the buttons are disabled; `note`: what comes back and what does not. */
export function removedList(items: readonly RemovedItem[], off: boolean, back: (r: RemovedItem) => void, note: string): Tpl {
  if (items.length === 0) return nothing;
  return html`<details class="gm-desk gm-removed"><summary>${t`Удалённые: ${items.length}`}</summary>
    <p class="gm-note">${note}</p>
    <ul class="gm-llist">${items.map((r) => html`<li class="gm-item-t">
      <span class="gm-quick-name">${r.name}<br><span class="gm-lrow-sub">${r.owner ? html`${t`игрок: ${r.owner}`} · ` : nothing}${t`удалено ${when(r.at)}`}</span></span>
      <button class="btn" type="button" aria-label=${t`Вернуть «${r.name}»`} ?disabled=${off} @click=${() => back(r)}>${t('Вернуть')}</button></li>`)}</ul>
  </details>`;
}
