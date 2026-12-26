// «В руке: …» in a figurine's menu, a row for each thing in its hand: on the flat map the disc takes every tap that would
// reach the thing, and whoever was given one must be able to put it down or pass it on. The row opens the thing's card.

import { html, nothing } from 'lit-html';
import type { Id } from '../../../shared/model.ts';
import { t } from '../../../shared/i18n.ts';
import { icon } from '../../shell/icons.ts';
import type { TableHost } from '../host.ts';
import type { Table, TableSlots } from '../table.ts';

/** Adds the rows; `select` opens the card of a thing. Returns the removal. */
export function mountHeld(table: Table<TableHost>, select: (id: Id) => void): () => void {
  const { store } = table;
  const rest: TableSlots['figurineRows'] = table.slots.figurineRows;
  table.slots.figurineRows = (id, menu) => {
    const held = store.objects().flatMap((v) => (v.view !== 'absent' && v.wreck === null && v.body.kind !== 'zone'
      && v.carrier?.kind === 'token' && v.carrier.id === id ? [v] : []));
    return html`${held.map((v) => html`<button type="button" class="sh-row" role="menuitem" @click=${() => {
      menu.close();
      select(v.id);
    }}>${icon('hand')}${t`В руке: «${v.name}»`}</button>`)}${rest?.(id, menu) ?? nothing}`;
  };
  return () => {
    if (rest) table.slots.figurineRows = rest;
    else delete table.slots.figurineRows;
  };
}
