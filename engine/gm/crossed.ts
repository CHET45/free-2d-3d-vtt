// Over the bottom panel of the GM's 3D page: a player led a figurine through a wall under the fog of war. «Вернуть» puts
// it back where it was, and the character forgets what the move opened; «Оставить» lets it stand. The name shows it.

import { html, nothing, render } from 'lit-html';
import type { FogCrossing } from '../../shared/protocol.ts';
import type { Id } from '../../shared/model.ts';
import type { Table } from '../table/table.ts';
import { t } from '../../shared/i18n.ts';

/** Lines shown at once: the rest wait for the answers above them. */
const LINES = 3;

export function mountCrossed(table: Table): void {
  const { wire } = table.store;
  const host = document.createElement('div');
  host.className = 'sh-glass gm-crossed';
  host.setAttribute('role', 'status');
  table.ctx.ui.shell.hud.above.appendChild(host);
  let list: FogCrossing[] = [];
  /** Figurines whose answer is on its way. */
  const sent = new Set<Id>();

  async function answer(token: Id, back: boolean): Promise<void> {
    if (sent.has(token)) return;
    sent.add(token);
    paint();
    const r = await wire.request<{ forgot: boolean }>('fog:crossed', { token, back });
    sent.delete(token);
    paint();
    // answered on another page of the GM meanwhile, or the figurine is gone: the list says so itself
    if (!r.ok && r.code !== 'not-found') table.toast(t('Ответ не дошёл до сервера, нажмите ещё раз'));
    else if (r.ok && back && !r.forgot) table.toast(t('Фигурка на прежнем месте, но разведанное осталось: сбросьте туман персонажа в «Настройках»'));
  }

  function paint(): void {
    host.hidden = list.length === 0;
    render(host.hidden ? nothing : html`${list.slice(0, LINES).map((c) => html`<div class="gm-crossed-row">
      <span>${t`Игрок ${c.by} провёл фигурку сквозь стену:`}
        <button type="button" class="gm-crossed-name" title=${t('Показать фигурку')} @click=${() => table.focusToken(c.token)}>${c.name}</button></span>
      <button type="button" class="sh-btn pri" ?disabled=${sent.has(c.token)} title=${t('Фигурка встанет, где была, а персонаж забудет всё, что увидел за стеной')} @click=${() => void answer(c.token, true)}>${t('Вернуть')}</button>
      <button type="button" class="sh-btn" ?disabled=${sent.has(c.token)} title=${t('Фигурка останется, где стоит, и увиденное тоже')} @click=${() => void answer(c.token, false)}>${t('Оставить')}</button>
    </div>`)}${list.length > LINES ? html`<div class="gm-crossed-more">${t`и ещё ${list.length - LINES}`}</div>` : nothing}`, host);
  }
  wire.on('fog:crossed', (now: FogCrossing[]) => {
    list = now;
    paint();
  });
  paint();
}
