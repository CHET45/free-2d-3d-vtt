// The party on a phone, behind its button on the pill (vitals.ts): the column of portraits (party.ts) has no room there.
// The same characters in the same order, each with its hit points as this page knows them and one button: the camera to
// the figurine, or the entrance for the character played that has none.

import { html, nothing, type TemplateResult } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { partyList, type PartyEntry } from '../state/select.ts';
import type { Table } from '../table.ts';
import { avatar, enterBlock, hpBar } from './parts.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

/** The popover's options for the list. */
export const PARTY_LIST_POP = { label: t('Отряд'), width: 300 } as const;

export function partyPop(table: Table): TemplateResult {
  const { store } = table;
  const pop = table.ctx.ui.shell.pop;
  const button = (e: PartyEntry): Tpl => {
    const { token } = e;
    if (token === null) {
      const why = enterBlock(table, e.char);
      return html`<button class="sh-btn" type="button" title=${why ?? nothing} ?disabled=${why !== null || !store.canEnter(e.char)}
        @click=${() => { pop.close(); void table.enterScene(e.char); }}>${t('Выйти на сцену')}</button>`;
    }
    return html`<button class="sh-btn" type="button" @click=${() => {
      pop.close();
      store.select(token);
      table.focusToken(token);
    }}>${t('К фигурке')}</button>`;
  };
  const row = (e: PartyEntry): Tpl => {
    const c = store.char(e.char);
    if (!c) return nothing;
    return html`<div class="party-li">
      ${avatar(c, 34, table.assetUrl)}
      <div class="party-li-who"><span class="party-li-name">${e.name}</span>${e.hp
        ? html`<span class="party-li-hp">${hpBar(e.hp)}<span class="hp-read">${e.hp.hp} / ${e.hp.hpMax}</span></span>`
        : nothing}</div>
      ${button(e)}
    </div>`;
  };
  return html`<div class="party-list"><h6>${t('Отряд')}</h6>${repeat(partyList(store), (e) => e.char, row)}</div>`;
}
