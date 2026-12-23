// «Короткий отдых» and «Длинный отдых» (the mockup's «Ресурсы» heading; spec «Лист»): a press lists the
// counters the rest returns (restPlan of shared/rest.ts) and returns them only after «Вернуть»; hit points untouched.
// The confirmation reads the store on every draw, so a counter spent meanwhile shows its value of the moment.

import { html, nothing } from 'lit-html';
import { restPlan } from '../../../shared/rest.ts';
import type { RestKind } from '../../../shared/rest.ts';
import type { Id } from '../../../shared/model.ts';
import { restEdit } from '../state/edits.ts';
import type { Target } from '../state/store.ts';
import type { Table } from '../table.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export const REST_POP_WIDTH = 280;

const TITLE: Record<RestKind, string> = { short: t('Короткий отдых'), long: t('Длинный отдых') };
const MARKED: Record<RestKind, string> = { short: t('со сбросом «короткий»'), long: t('со сбросом «короткий» или «длинный»') };

/** The confirmation of a rest at `at`. */
export function openRest(table: Pick<Table, 'ctx' | 'store'>, at: Element, target: Target, kind: RestKind): void {
  const { store } = table;
  const pop = table.ctx.ui.shell.pop;
  pop.open(at, () => {
    const plan = restPlan(store.countersOf(target), kind);
    return html`<div class="rest-pop">
      <b>${TITLE[kind]}</b>
      ${plan.length === 0
        ? html`<p class="sh-pop-hint">${t`Нечего возвращать: счётчики ${MARKED[kind]} уже полны.`}</p>
            <div class="rest-btns"><button class="sh-btn" type="button" @click=${() => pop.close()}>${t('Закрыть')}</button></div>`
        : html`<div class="sm mut">${t('Вернутся к максимуму:')}</div>
            ${plan.map((l) => html`<div class="rest-line sm"><span class="sp">${l.name}</span> ${l.from} → ${l.to}</div>`)}
            <p class="sh-pop-hint">${t('Хиты отдых не трогает.')}</p>
            <div class="rest-btns">
              <button class="sh-btn pri" type="button" @click=${() => {
                store.patchChar(target.char, restEdit(kind));
                pop.close();
              }}>${t('Вернуть')}</button>
              <button class="sh-btn" type="button" @click=${() => pop.close()}>${t('Отмена')}</button>
            </div>`}
    </div>`;
  }, { label: TITLE[kind], width: REST_POP_WIDTH });
}

/**
 * The two buttons of a rest for the heading of the counters. Only for a character whose counters are its own (a unique
 * one: a template's figurine keeps its own); `live`: the viewer changes this sheet's values.
 */
export function restButtons(table: Pick<Table, 'ctx' | 'store'>, char: { id: Id; unique: boolean }, live: boolean): Tpl {
  if (!live || !char.unique) return nothing;
  const pop = table.ctx.ui.shell.pop;
  const press = (kind: RestKind) => (e: Event) => {
    const at = e.currentTarget as Element;
    if (pop.isOpen(at)) pop.close();
    else openRest(table, at, { char: char.id, token: null }, kind);
  };
  return html`<span class="rest-buttons">
    <button class="sh-btn rest-btn" type="button" aria-haspopup="dialog" @click=${press('short')}>${t('Короткий отдых')}</button>
    <button class="sh-btn rest-btn" type="button" aria-haspopup="dialog" @click=${press('long')}>${t('Длинный отдых')}</button>
  </span>`;
}
