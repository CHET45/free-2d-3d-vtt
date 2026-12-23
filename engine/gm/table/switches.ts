// The GM's table switch in the console section «Игроки»: the sheets open or closed for editing, as the approved
// mockup draws it (state chip, then the chip that turns it over).

import { html } from 'lit-html';
import type { Settings } from '../../../shared/model.ts';
import type { Table } from '../../table/table.ts';
import { mountView } from '../../table/ui/view.ts';
import type { View } from '../../table/ui/view.ts';

/** The other state of the switch. The server broadcasts the result to every screen, this one included. */
export function flip(s: Settings, key: 'lockSheets'): Partial<Settings> {
  return { [key]: !s[key] };
}

/** «Листы», their state and the chip that turns it over; disabled while the server is out of reach. */
export function mountSwitches(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['settings', 'phase'], () => {
    const locked = store.settings().lockSheets;
    return html`<div class="gm-item gm-sheets"><div class="gm-item-t"><b>Листы</b>
      <span class="sh-chip gm-sheets-state">${locked ? 'закрыты для правки' : 'открыты для правки'}</span>
      <button class="sh-chip gm-sheets-flip" type="button" data-locked=${locked ? 'true' : 'false'}
        title=${locked ? 'Игроки снова смогут править свои листы' : 'Игроки смогут менять только хиты, счётчики и заметки'}
        ?disabled=${store.phase() !== 'ready'} @click=${() => store.setSettings(flip(store.settings(), 'lockSheets'))}>${locked ? 'открыть' : 'закрыть'}</button>
    </div></div>`;
  });
}
