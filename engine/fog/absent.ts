// A player whose figurine is not on a map with walls, or on a 3D scene under the fog of war, sees nothing but darkness:
// this says why, and lets him put the figurine down where the map has a point for it (`WallsView.enter`).

import { html, nothing, render } from 'lit-html';
import type { Table } from '../table/table.ts';
import type { MapSight } from './view.ts';
import { t } from '../../shared/i18n.ts';

export function mountAbsent(table: Table, sight: Pick<MapSight, 'walled' | 'enter' | 'onChange'> & {
  /** Nothing shows till a page of the GM opens: said to whoever looks, a figurine of his or none. */
  blind?(): boolean;
}): () => void {
  const { store } = table;
  const host = document.createElement('div');
  host.className = 'sh-glass map-absent';
  host.setAttribute('role', 'status');
  host.hidden = true;
  table.ctx.ui.shell.hud.above.appendChild(host);

  function paint(): void {
    const ready = store.phase() === 'ready';
    const blind = ready && sight.blind?.() === true;
    const mine = store.myChars();
    const out = ready && sight.walled() && mine.length > 0 && !mine.some((c) => store.tokensOf(c.id).length > 0);
    host.hidden = !out && !blind;
    const first = mine[0];
    render(blind ? html`<span>${t('Пока темно: сцена откроется, когда ведущий откроет свою страницу.')}</span>` : !out ? nothing : sight.enter() && first ? html`<span>${t('Здесь темно: вашей фигурки нет на карте.')}</span>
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
