// «Глазами игрока» on a 2D map: the fog solid and, on a map with walls, what the characters of all the players see
// together or those of one of them. The choice stands in the strip over the panel while the view is on, so that nobody
// forgets it. Who is looked through is this page's own (request `walls:as`), so it is asked again after every connect.

import { html } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { Table } from '../../engine/table/table.ts';
import { errorText } from '../../engine/table/ui/errors.ts';
import type { App2d } from '../app.ts';
import type { Fog2d } from '../fog/layer.ts';
import type { Sight2d } from '../fog/sight.ts';
import { t } from '../../shared/i18n.ts';

export function mountEyes2d(table: Table<App2d>, fog: Fog2d, sight: Sight2d): () => void {
  const { store } = table;
  /** Null: every player at once. */
  let who: string | null = null;
  const refresh = (): void => table.hudButtons.refresh();

  /** The players whose characters stand on the map. */
  const names = (): string[] => {
    const owners = store.tokens().flatMap((t) => store.char(t.char)?.owner ?? []);
    return [...new Set(owners)].sort((a, b) => a.localeCompare(b, 'ru'));
  };
  async function look(name: string | null): Promise<void> {
    who = name;
    refresh();
    const r = await store.wire.request('walls:as', { name });
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
  }
  const toggle = (): void => {
    fog.setEyes(!fog.eyes());
    if (!fog.eyes() && who !== null) void look(null);
    refresh();
  };
  const options = (): TemplateResult => {
    const list = names();
    if (who !== null && !list.includes(who)) list.push(who);
    return html`<span>${t('Глазами игрока')}</span>${sight.walled() && list.length > 0 ? html`<span class="sh-seg" role="group" aria-label=${t('Чьими глазами')}>
      <button type="button" aria-pressed=${String(who === null)} @click=${() => void look(null)}>${t('Все вместе')}</button>
      ${list.map((n) => html`<button type="button" aria-pressed=${String(who === n)} @click=${() => void look(n)}>${n}</button>`)}</span>` : ''}`;
  };

  const offs = [
    table.hudButtons.addTool({ id: 'eyes2d', label: t('Глазами игрока'), icon: 'eye', active: fog.eyes, toggle, options }),
    store.on('phase', () => {
      if (store.phase() === 'ready' && who !== null) void look(who);
    }),
    store.on('tokens', () => {
      if (fog.eyes()) refresh();
    }),
    sight.onChange(() => {
      if (fog.eyes()) refresh();
    }),
  ];
  return () => {
    for (const off of offs.reverse()) off();
  };
}
