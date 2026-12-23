// A player whose figurine is not on a map with walls sees nothing but darkness: this says why, and lets him put the
// figurine down where the map has a point for it (`WallsView.enter`).

import { html, nothing, render } from 'lit-html';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import type { Sight2d } from './sight.ts';
import { t } from '../../shared/i18n.ts';

export function mountAbsent2d(table: Table<App2d>, sight: Sight2d): () => void {
  const { store } = table;
  const host = document.createElement('div');
  host.className = 'sh-glass absent2d';
  host.setAttribute('role', 'status');
  host.hidden = true;
  table.ctx.ui.shell.hud.above.appendChild(host);

  function paint(): void {
    const mine = store.myChars();
    const out = store.phase() === 'ready' && sight.walled() && mine.length > 0 && !mine.some((c) => store.tokensOf(c.id).length > 0);
    host.hidden = !out;
    const first = mine[0];
    render(!out ? nothing : sight.enter() && first ? html`<span>${t('Здесь темно: вашей фигурки нет на карте.')}</span>
      <button type="button" class="sh-btn pri" @click=${() => void table.enterScene(first.id)}>${t('Выйти на карту')}</button>`
      : html`<span>${t('Здесь темно: ведущий ещё не поставил вашу фигурку.')}</span>`, host);
  }
  const offs = [sight.onChange(paint), store.on('tokens', paint), store.on('chars', paint), store.on('phase', paint)];
  paint();
  return () => {
    for (const off of offs) off();
    host.remove();
  };
}
