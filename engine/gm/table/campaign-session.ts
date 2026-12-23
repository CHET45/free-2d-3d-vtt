// The GM's campaign-wide session number; defaults of new records follow the broadcast campaign setting.
import { html } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { field } from '../../table/ui/field.ts';
import { mountView } from '../../table/ui/view.ts';
import type { View } from '../../table/ui/view.ts';
import { t } from '../../../shared/i18n.ts';

export function mountCampaignSession(host: HTMLElement, table: Table): View {
  const { store } = table;
  async function save(session: number | 'next'): Promise<void> {
    const r = await store.wire.request('campaign:patch', { session });
    if (!r.ok) table.toast(t`Сессия не изменена: ${errorText(r)}`);
  }
  return mountView(host, store, ['campaign', 'phase'], () => {
    const current = store.campaign().session;
    const session = current ?? 1;
    const ready = store.phase() === 'ready';
    return html`<div class="gm-item"><b>${t('Сессия кампании')}</b><div class="gm-item-t">
      <input class="inp gm-session-number" type="number" aria-label=${t('Сессия кампании')} title=${t('Enter — сохранить')}
        min=${LIMITS.session[0]} max=${LIMITS.session[1]} step="1" ?disabled=${!ready}
        ${field<number | undefined>({ value: current, format: (n) => String(n ?? 1), parse: (raw) => {
          if (!/^\d+$/.test(raw.trim())) return undefined;
          const n = Number(raw);
          return Number.isInteger(n) && n >= LIMITS.session[0] && n <= LIMITS.session[1] ? n : undefined;
        }, commit: (n) => { if (n !== undefined) void save(n); } })}>
      <button class="sh-chip gm-session-next" type="button" ?disabled=${!ready || session >= LIMITS.session[1]}
        @click=${() => void save('next')}>${t('Следующая сессия')}</button>
    </div><div class="mut">${t('Номер для новых карточек и записей. Старые записи сохраняют свои номера.')}</div></div>`;
  });
}
