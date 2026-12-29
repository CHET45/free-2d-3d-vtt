// «Вернуть вещь» at the line of a thing one player gave another, in the GM's journal: it goes back to the one who gave it as
// far as the other has it still (server/gifts.ts `turnGift`). What did not go says why under its button, which stays.

import { html, nothing } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import type { UndoLeft } from '../../../shared/protocol.ts';
import { createOnce } from '../../table/state/once.ts';
import type { Table } from '../../table/table.ts';
import { refusalText } from '../../table/ui/errors.ts';
import { leftText } from '../undo.ts';

/** Fills `slots.giftLine`. */
export function mountGiftBack(table: Table): void {
  const { store, journal } = table;
  const once = createOnce(store.wire);
  const busy = new Set<string>();
  /** Why the last press at a line moved nothing. */
  const why = new Map<string, string>();
  const backOf = (id: string): 'can' | 'done' | undefined => {
    const e = journal.entries().find((x) => x.id === id);
    return e?.kind === 'say' ? e.give?.back : undefined;
  };

  async function send(id: string): Promise<void> {
    if (busy.has(id)) return;
    busy.add(id);
    why.delete(id);
    table.refresh();
    const r = await once.request<{ done?: boolean; left?: UndoLeft[] }>('item:back', [id], { id });
    busy.delete(id);
    const left = r.ok ? leftText(r.left ?? []) : [];
    if (!r.ok) why.set(id, refusalText(r));
    else if (r.done === false && left.length > 0) why.set(id, left.join('. '));
    else table.toast([r.done === false ? t('Эту вещь уже вернули') : t('Вещь возвращена'), ...left].join('. '));
    table.refresh();
  }

  table.slots.giftLine = (id) => {
    const back = backOf(id);
    if (back === undefined) return nothing;
    if (back === 'done') return html`<small class="mut">${t('вещь возвращена')}</small>`;
    return html`<button type="button" class="jr-reply gm-gift-back" title=${t('Вещь вернётся к тому, кто её передал')} ?disabled=${busy.has(id) || store.phase() !== 'ready'}
      @click=${() => void send(id)}>${t('Вернуть вещь')}</button>${why.has(id) ? html`<small class="mut" role="status">${why.get(id)}</small>` : nothing}`;
  };
}
