// The GM's block «ЭФФЕКТЫ» in «Инструменты»: the lasting effects a real cast left on the selected figurine, each
// with its round of how many (or ∞), what is left, and «Снять», which takes it off on every screen (token:patch
// `dropEffect`). «Следующий раунд» takes off the ones whose rounds ran out by itself. The same effects stand as chips under
// the figurine on every page (engine/table/lasting-chips.ts).

import { html } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { roundsLabel, roundsLeft } from '../../../shared/lasting.ts';
import type { Id } from '../../../shared/model.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { t } from '../../../shared/i18n.ts';

/** Before «ФИГУРКА» (−20) of a rig figurine. */
const BLOCK_ORDER = -25;
const GM_ONLY = t('игроки не видят');

/** Registers the block; returns a function that removes it. */
export function mountEffectTools(table: Table): () => void {
  const { store } = table;

  const drop = (token: Id, effect: Id): void => {
    void store.rigToken(token, { dropEffect: effect }).then((res) => {
      if (!res.ok) table.toast(errorText(res));
    });
  };

  const render = (): TemplateResult => {
    const id = store.selection();
    const token = id === null ? undefined : store.token(id);
    const effects = token?.effects ?? [];
    if (!token || effects.length === 0) return html``;
    const name = token.label ?? store.charOf(token.id)?.name ?? '';
    const busy = store.phase() !== 'ready';
    return html`<h6>${t`ЭФФЕКТЫ · ${name}`}</h6>
      <div class="sh-pop-pad gm-fx" ?inert=${busy}>
        ${effects.map((e) => html`<div class="gm-fx-row" data-effect=${e.id}>
          <span class="gm-fx-name">${e.name ?? t('эффект')}</span>
          <span class="mut sm">${[e.ends === null ? roundsLeft(null) : t`Идёт раунд ${roundsLabel(e.ends)} · ${roundsLeft(e.ends)}`, ...(e.hidden ? [GM_ONLY] : [])].join(' · ')}</span>
          <button type="button" class="sh-chip gm-fx-drop" title=${t('Снять эффект с фигурки на всех экранах')} @click=${() => drop(token.id, e.id)}>${t('Снять')}</button>
        </div>`)}
      </div>`;
  };

  const remove = table.hudButtons.addToolsBlock({ id: 'gm-fx', order: BLOCK_ORDER, render });
  // the server's word on the figurine, and another selection, show in the open menu at once
  const off = store.on(['tokens', 'selection', 'chars', 'phase', 'turn'], () => table.hudButtons.refresh());
  return () => {
    off();
    remove();
  };
}
