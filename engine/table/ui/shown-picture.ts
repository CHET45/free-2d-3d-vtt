// A picture the GM shows (`picture:show`): over the whole page, with the GM's words under it. It closes by «×», Escape or
// a click beside it, and by itself when the GM takes it off every screen. The line of the journal opens it again
// (ui/journal.ts), so nothing is lost by closing it. A press on the picture shows it in its own size, to be scrolled.

import { html, nothing, render } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import type { AssetId } from '../../../shared/model.ts';
import type { ShownPicture } from '../../../shared/protocol.ts';
import type { Wire } from '../state/store.ts';
import './shown-picture.css';

export type Picture = Pick<ShownPicture, 'asset' | 'title'>;
export interface PictureView {
  open(p: Picture): void;
  close(): void;
  current(): Picture | null;
}

export function mountShownPicture(wire: Pick<Wire, 'on'>, url: (id: AssetId) => string): PictureView {
  const host = document.createElement('div');
  document.body.appendChild(host);
  let shown: Picture | null = null;
  let full = false;
  let failed = false;

  function paint(): void {
    const p = shown;
    render(p === null ? nothing : html`<div class="shown-picture" data-modal role="dialog" aria-modal="true" aria-label=${p.title || t('Картинка')}
      @click=${(e: Event) => { if (e.target === e.currentTarget) close(); }}>
      <div class=${full ? 'sp-box full' : 'sp-box'} @click=${(e: Event) => { if (e.target === e.currentTarget) close(); }}>
        ${failed ? html`<p class="panel sp-failed">${t('Картинка не загрузилась. Проверьте связь и откройте её из журнала.')}</p>`
          : html`<img src=${url(p.asset)} alt=${p.title} title=${full ? t('Уместить на экран') : t('Показать крупно')}
              @error=${() => { failed = true; paint(); }} @click=${() => { full = !full; paint(); }}>`}</div>
      ${p.title ? html`<p class="sp-title">${p.title}</p>` : nothing}
      <button type="button" class="panel btn sp-close" @click=${close}>${t('Закрыть')}</button>
    </div>`, host);
  }
  function open(p: Picture): void {
    shown = p;
    full = failed = false;
    paint();
  }
  function close(): void {
    if (shown === null) return;
    shown = null;
    paint();
  }

  // before the page's own keys: an overlay of the page keeps them away anyway ([data-modal])
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || shown === null) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }, true);
  wire.on('picture', (p: ShownPicture | null) => (p === null ? close() : open(p)));

  return { open, close, current: () => shown };
}
