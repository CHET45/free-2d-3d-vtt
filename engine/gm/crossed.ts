// Over the bottom panel of the GM's 3D page: a player led a figurine through a wall under the fog of war. «Вернуть» puts
// it back where it was, and the character forgets what the move opened; «Оставить» lets it stand. The name shows it.
// The same for a figurine put on the scene behind the wall, which «Вернуть» takes off, and for one its player took off
// since, of which only the memory is left.

import { html, nothing, render } from 'lit-html';
import type { FogCrossing } from '../../shared/protocol.ts';
import type { Id } from '../../shared/model.ts';
import type { Table } from '../table/table.ts';
import { t } from '../../shared/i18n.ts';

/** What happened, for the line; what «Вернуть» and «Оставить» do; what is said when the memory could not be brought back. */
interface Words { line(by: string): string; back: string; leave: string; kept: string }
const LED: Words = {
  line: (by) => t`Игрок ${by} провёл фигурку сквозь стену:`,
  back: t('Фигурка встанет, где была, а персонаж забудет всё, что увидел за стеной'),
  leave: t('Фигурка останется, где стоит, и увиденное тоже'),
  kept: t('Фигурка на прежнем месте, но разведанное осталось: сбросьте туман персонажа в «Настройках»'),
};
const PUT: Words = {
  line: (by) => t`Игрок ${by} выставил фигурку за стеной:`,
  back: t('Фигурка уйдёт со сцены, а персонаж забудет всё, что увидел за стеной'),
  leave: LED.leave,
  kept: t('Фигурка убрана со сцены, но разведанное осталось: сбросьте туман персонажа в «Настройках»'),
};
const GONE: Words = {
  line: (by) => t`Игрок ${by} побывал за стеной и убрал фигурку:`,
  back: t('Персонаж забудет всё, что увидел за стеной'),
  leave: t('Увиденное за стеной останется у персонажа'),
  kept: t('Разведанное осталось: сбросьте туман персонажа в «Настройках»'),
};
const wordsOf = (c: FogCrossing): Words => (c.gone ? GONE : c.put ? PUT : LED);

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

  async function answer(c: FogCrossing, back: boolean): Promise<void> {
    const { token } = c;
    if (sent.has(token)) return;
    sent.add(token);
    paint();
    const r = await wire.request<{ forgot: boolean }>('fog:crossed', { token, back });
    sent.delete(token);
    paint();
    // answered on another page of the GM meanwhile, or the figurine is gone: the list says so itself
    if (!r.ok && r.code !== 'not-found') table.toast(t('Ответ не дошёл до сервера, нажмите ещё раз'));
    else if (r.ok && back && !r.forgot) table.toast(wordsOf(c).kept);
  }

  function paint(): void {
    host.hidden = list.length === 0;
    render(host.hidden ? nothing : html`${list.slice(0, LINES).map((c) => html`<div class="gm-crossed-row">
      <span>${wordsOf(c).line(c.by)}
        ${c.gone ? html`<b>${c.name}</b>` : html`<button type="button" class="gm-crossed-name" title=${t('Показать фигурку')} @click=${() => table.focusToken(c.token)}>${c.name}</button>`}</span>
      <button type="button" class="sh-btn pri" ?disabled=${sent.has(c.token)} title=${wordsOf(c).back} @click=${() => void answer(c, true)}>${t('Вернуть')}</button>
      <button type="button" class="sh-btn" ?disabled=${sent.has(c.token)} title=${wordsOf(c).leave} @click=${() => void answer(c, false)}>${t('Оставить')}</button>
    </div>`)}${list.length > LINES ? html`<div class="gm-crossed-more">${t`и ещё ${list.length - LINES}`}</div>` : nothing}`, host);
  }
  wire.on('fog:crossed', (now: FogCrossing[]) => {
    list = now;
    paint();
  });
  paint();
}
