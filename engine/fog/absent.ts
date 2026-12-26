// A player whose figurine is not on a map with walls, or on a 3D scene under the fog of war, sees nothing but darkness:
// this says why, and where the map has a point for it (`WallsView.enter`) names the button of the panel below that puts the
// figurine down. One who watches
// without a character sees through nobody's eyes (viewerChars of server/fog.ts), and is told so too.

import { html, nothing, render } from 'lit-html';
import type { FogCover } from '../../shared/protocol.ts';
import type { Table } from '../table/table.ts';
import { onStarved, starved } from '../shell/canvas-loss.ts';
import { enterBlock } from '../table/ui/parts.ts';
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
  host.className = 'sh-glass map-absent sh-wait';
  host.setAttribute('role', 'status');
  host.hidden = true;
  table.ctx.ui.shell.hud.above.appendChild(host);

  function paint(): void {
    const ready = store.phase() === 'ready';
    const covered = ready ? coverLine(sight.cover?.() ?? null) || (starved() ? t('Темно: устройству не хватает памяти, чтобы нарисовать туман. Закройте лишние вкладки, карта откроется сама.') : '') : '';
    const mine = store.myChars();
    const out = ready && sight.walled() && mine.length > 0 && !mine.some((c) => store.tokensOf(c.id).length > 0);
    const watches = ready && sight.walled() && mine.length === 0 && store.me().role === 'player' && store.me().tv !== true;
    host.hidden = !out && !watches && covered === '';
    const first = mine[0];
    render(covered !== '' ? html`<span>${covered}</span>`
      : watches ? html`<span>${t('Здесь темно: карту открывают глаза персонажей, а вы смотрите без персонажа.')}</span>
      <button type="button" class="sh-btn" @click=${() => table.openLobby()}>${t('Выбрать персонажа')}</button>`
      : !out ? nothing : sight.enter() && first ? html`<span>${t('Здесь темно: вашей фигурки нет на карте.')}${enterBlock(table, first.id) === null && store.canEnter(first.id) ? ` ${t('Нажмите «Выйти на сцену».')}` : ''}</span>`
      : html`<span>${t('Здесь темно: ведущий ещё не поставил вашу фигурку.')}</span>`, host);
  }
  const offs = [onStarved(paint), sight.onChange(paint), store.on('tokens', paint), store.on('chars', paint), store.on('phase', paint), store.on('selection', paint)];
  paint();
  return () => {
    for (const off of offs) off();
    host.remove();
  };
}
