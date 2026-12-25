// A player whose figurine is not on a map with walls, or on a 3D scene under the fog of war, sees nothing but darkness:
// this says why, and lets him put the figurine down where the map has a point for it (`WallsView.enter`).

import { html, nothing, render } from 'lit-html';
import type { FogCover } from '../../shared/protocol.ts';
import type { Table } from '../table/table.ts';
import type { MapSight } from './view.ts';
import { t } from '../../shared/i18n.ts';

/** Why the whole scene is dark, in words; '' when it is not. */
export function coverLine(c: FogCover | null): string {
  if (c === 'blind') return t('Пока темно: сцена откроется, когда ведущий откроет свою страницу.');
  if (c === 'failed') return t('Темно: стол не смог посчитать, что видно персонажам. Ведущему это уже показано.');
  return c === 'wait' ? t('Пока темно: стол считает, что видно персонажам. Сцена откроется сама.') : '';
}

export function mountAbsent(table: Table, sight: Pick<MapSight, 'walled' | 'enter' | 'onChange'> & {
  /** Nothing shows at all, and why: said to whoever looks, a figurine of his or none. */
  cover?(): FogCover | null;
}): () => void {
  const { store } = table;
  const host = document.createElement('div');
  host.className = 'sh-glass map-absent';
  host.setAttribute('role', 'status');
  host.hidden = true;
  table.ctx.ui.shell.hud.above.appendChild(host);

  function paint(): void {
    const ready = store.phase() === 'ready';
    const covered = ready ? coverLine(sight.cover?.() ?? null) : '';
    const mine = store.myChars();
    const out = ready && sight.walled() && mine.length > 0 && !mine.some((c) => store.tokensOf(c.id).length > 0);
    host.hidden = !out && covered === '';
    const first = mine[0];
    render(covered !== '' ? html`<span>${covered}</span>` : !out ? nothing : sight.enter() && first ? html`<span>${t('Здесь темно: вашей фигурки нет на карте.')}</span>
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
