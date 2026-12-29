// «Передать» in an opened thing of the inventory: to whom, how many, and a second press that does it. The thing moves on
// the server in one step (server/gifts.ts); on a link that loses the answer the same press again makes no second one.

import { html, nothing } from 'lit-html';
import { nameKey } from '../../../shared/ids.ts';
import type { Id, Item } from '../../../shared/model.ts';
import { itemVis } from '../../../shared/sheet.ts';
import type { CharView } from '../../../shared/view.ts';
import { t } from '../../../shared/i18n.ts';
import { createOnce } from '../state/once.ts';
import type { Table } from '../table.ts';
import { refusalText } from './errors.ts';
import type { Tpl } from './view.ts';

/** So long the edits of the thing typed a moment ago have to reach the server before it goes. */
const SENT_MS = 5_000;

export interface Giving {
  /** The button that opens the box; nothing where there is nobody to give to. */
  button(from: Id, it: Item): Tpl;
  /** The box of the thing it was opened for. */
  box(from: Id, it: Item): Tpl;
}

export function createGiving(table: Table, refresh: () => void): Giving {
  const { store } = table;
  const gm = table.role === 'gm';
  const once = createOnce(store.wire);
  /** `qty`: as typed. */
  let at: { item: Id; to: Id | null; qty: string; busy: boolean } | null = null;

  const played = (c: CharView): boolean => c.kind === 'pc' && c.owner !== null;
  /** A player gives to the characters of the players; the GM to anybody, the played ones first. */
  function receivers(from: Id): { party: CharView[]; rest: CharView[] } {
    const all = store.chars().filter((c) => c.id !== from);
    return { party: all.filter(played), rest: gm ? all.filter((c) => !played(c)) : [] };
  }
  /** Whether the whole party will read the thing there: the receiver keeps his things open to it, and the GM's things go by the GM's choice. */
  function open(c: CharView, it: Item): boolean {
    const vis = c.records?.inventory.vis ?? {};
    const by = it.by === '' ? '' : nameKey(c.owner ?? '');
    return Object.hasOwn(vis, by) && vis[by] === 'party';
  }
  /** Whether the GM reads the thing where it is: then he reads all of it at the receiver's too. */
  function gmReads(from: Id, it: Item): boolean {
    const c = store.char(from);
    return it.by === '' || (c?.records !== undefined && itemVis(c.records.inventory, it) !== 'me');
  }
  const nobody = (from: Id): boolean => {
    const { party, rest } = receivers(from);
    return party.length + rest.length === 0;
  };

  async function give(from: Id, it: Item, to: Id, qty: number): Promise<void> {
    if (at === null || at.busy) return;
    const mine = at;
    mine.busy = true;
    refresh();
    store.sendNow(false);
    for (const end = Date.now() + SENT_MS; store.unsent() && store.phase() === 'ready' && Date.now() < end;) await new Promise((done) => setTimeout(done, 30));
    const name = store.char(to)?.name ?? '';
    const res = await once.request('item:give', [from, it.id, to, qty], { from, item: it.id, to, qty });
    mine.busy = false;
    if (res.ok && at === mine) at = null;
    table.toast(res.ok ? t`Передано: ${it.name} × ${qty} → ${name}`
      : res.code === 'timeout' ? t('Сервер не ответил, вещь могла уйти. Нажмите ещё раз: второй раз она не уйдёт')
      : t`Не передано. ${refusalText(res)}`);
    refresh();
  }

  function box(from: Id, it: Item): Tpl {
    if (at === null || at.item !== it.id || nobody(from)) return nothing;
    const cancel = html`<button type="button" class="btn" @click=${() => { at = null; refresh(); }}>${t('Отмена')}</button>`;
    if (!gm && (it.ability !== null || it.counter !== null)) {
      return html`<div class="rec-give" role="group" aria-label=${t('Передать вещь')}><p>${t('Вещь со способностью или счётчиком передаёт ведущий: попросите его')}</p><div class="rec-ln">${cancel}</div></div>`;
    }
    const { party, rest } = receivers(from);
    const to = [...party, ...rest].find((c) => c.id === at!.to) ?? (party.length + rest.length === 1 ? [...party, ...rest][0]! : null);
    const qty = it.qty > 1 ? Number(at.qty) : 1;
    const good = Number.isInteger(qty) && qty >= 1 && qty <= it.qty;
    const option = (c: CharView): Tpl => html`<option value=${c.id} ?selected=${c.id === to?.id}>${c.owner === null ? c.name : `${c.name} (${c.owner})`}</option>`;
    return html`<div class="rec-give" role="group" aria-label=${t('Передать вещь')}>
      <label class="rec-ln"><span class="mut">${t('Кому')}</span><select class="rec-f" aria-label=${t('Кому передать')} ?disabled=${at.busy}
        @change=${(e: Event) => { at!.to = (e.target as HTMLSelectElement).value || null; refresh(); }}>
        <option value="" ?selected=${to === null}>${t('— выберите —')}</option>
        ${rest.length === 0 ? party.map(option) : html`<optgroup label=${t('Персонажи игроков')}>${party.map(option)}</optgroup><optgroup label=${t('Остальные')}>${rest.map(option)}</optgroup>`}
      </select></label>
      ${it.qty > 1 ? html`<label class="rec-ln rec-num"><span class="mut">${t`Сколько из ${it.qty}`}</span><input class="rec-f" type="number" inputmode="numeric" min="1" max=${it.qty} aria-label=${t('Сколько передать')}
        ?disabled=${at.busy} .value=${at.qty} @input=${(e: Event) => { at!.qty = (e.target as HTMLInputElement).value; refresh(); }}></label>` : nothing}
      <p class="mut">${gm ? t('Уйдут и заметка, бонусы, атака, способность. Владельцы обоих прочтут об этом в журнале.')
        : gmReads(from, it) ? t('Уйдут и заметка, бонусы, атака. Ведущий видит эту вещь у вас, всю её он увидит и у нового владельца.')
        : t('Уйдут и заметка, бонусы, атака. Название и число увидит и ведущий.')}${it.counter !== null ? ` ${t('Счётчик вещи останется на прежнем листе.')}` : ''}</p>
      ${to !== null && open(to, it) ? html`<p class="rec-give-open-to" role="status">${t`Инвентарь персонажа ${to.name} открыт партии: вещь и всё, что о ней написано, увидят все игроки.`}</p>` : nothing}
      <div class="rec-ln"><button type="button" class="btn primary" ?disabled=${at.busy || to === null || !good || store.phase() !== 'ready'}
        @click=${() => to !== null && void give(from, it, to.id, qty)}>${to === null ? t('Передать') : t`Передать: ${to.name}`}</button>${cancel}</div>
    </div>`;
  }

  /** The box opened under a press low on the screen of a phone: its own button must not stay below the edge. */
  function shown(): void {
    refresh();
    requestAnimationFrame(() => document.querySelector('.rec-give')?.scrollIntoView?.({ block: 'nearest' }));
  }

  return {
    button(from, it) {
      if (it.qty < 1 || nobody(from) || at?.item === it.id) return nothing;
      return html`<button type="button" class="btn small rec-give-open" @click=${() => { at = { item: it.id, to: null, qty: '1', busy: false }; shown(); }}>${t('Передать')}</button>`;
    },
    box,
  };
}
