// The GM's switches of the table: in the console section «Игроки» the sheets open or closed for editing, as the approved
// mockup draws it (state chip, then the chip that turns it over), and «Пауза стола» of the tools menu, which stands
// under the scene button while it is on. The recording of the session is another thing (../play-session.ts).

import { html, nothing } from 'lit-html';
import type { Settings } from '../../../shared/model.ts';
import { icon } from '../../shell/icons.ts';
import type { Table } from '../../table/table.ts';
import { mountView } from '../../table/ui/view.ts';
import type { View } from '../../table/ui/view.ts';
import { t } from '../../../shared/i18n.ts';

/** The other state of the switch. The server broadcasts the result to every screen, this one included. */
export function flip(s: Settings, key: 'lockSheets' | 'paused'): Partial<Settings> {
  return { [key]: !s[key] };
}

/** «Листы», their state and the chip that turns it over; disabled while the server is out of reach. */
export function mountSwitches(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['settings', 'phase'], () => {
    const locked = store.settings().lockSheets;
    return html`<div class="gm-item gm-sheets"><div class="gm-item-t"><b>${t('Листы')}</b>
      <span class="sh-chip gm-sheets-state">${locked ? t('закрыты для правки') : t('открыты для правки')}</span>
      <button class="sh-chip gm-sheets-flip" type="button" data-locked=${locked ? 'true' : 'false'}
        title=${locked ? t('Игроки снова смогут править свои листы') : t('Игроки смогут менять только хиты, счётчики, вещи, записи и тексты «О себе»')}
        ?disabled=${store.phase() !== 'ready'} @click=${() => store.setSettings(flip(store.settings(), 'lockSheets'))}>${locked ? t('открыть') : t('закрыть')}</button>
    </div></div>`;
  });
}

/** «Пауза стола»: the switch of the tools menu, and while it is on a button over the scene that goes on with the game. */
export function mountPause(table: Table): void {
  const { store } = table;
  const flipIt = (): void => store.setSettings(flip(store.settings(), 'paused'));
  table.hudButtons.addTool({
    id: 'pause', label: t('Пауза стола'), icon: 'pause', setting: true, active: () => store.settings().paused === true, toggle: flipIt,
  });
  store.on('settings', () => table.hudButtons.refresh());
  const host = document.createElement('div');
  table.ctx.ui.shell.notices.appendChild(host);
  mountView(host, store, ['settings', 'phase'], () => {
    host.hidden = store.settings().paused !== true;
    return host.hidden ? nothing : html`<button class="panel net-chip net-pause gm-pause" type="button" ?disabled=${store.phase() !== 'ready'}
      title=${t('Игроки сейчас не могут ходить, применять способности и открывать двери')} aria-label=${`${t('Стол на паузе')} · ${t('продолжить')}`}
      @click=${flipIt}>${icon('pause')}<span class="gm-pause-text">${t('Стол на паузе')} · <u>${t('продолжить')}</u></span></button>`;
  });
}
