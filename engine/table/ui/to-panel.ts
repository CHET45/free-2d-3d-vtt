// «на панель» (the approved mockup's chip `data-add`): puts a technique, an attack, a
// feature or an item of the sheet on the bottom panel through `table.bar`. The one hook for every row
// that offers it: the technique cards and the attack table of «Персонаж», the inventory of «Записи», and the feature rows
// to come: `toPanel(table, char, { kind: 'feature', id })`. Drawn only while the viewer may change that panel.

import { html, nothing } from 'lit-html';
import type { BarCell, Id } from '../../../shared/model.ts';
import type { Table } from '../table.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export function toPanel(table: Table, char: { id: Id }, cell: BarCell): Tpl {
  if (!table.bar.canEdit(char.id)) return nothing;
  return html`<button class="sh-chip to-panel" type="button" @click=${(e: Event) => {
    // the row under it opens, closes or rolls on a click of its own
    e.stopPropagation();
    table.bar.add(char.id, cell);
  }}>${t('на панель')}</button>`;
}
