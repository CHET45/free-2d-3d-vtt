// A picture the GM shows (`picture:show`): over the whole page, with the GM's words under it; or his text, a letter or a
// note, as a sheet with its title, scrolled when it is long (on a television, which scrolls nothing, in smaller letters). It closes by «×», Escape or a click beside it, and by itself
// when the GM takes it off every screen. The line of the journal opens it again (ui/journal.ts), so nothing is lost by
// closing it. A press on the picture (a button: Enter and Space do it too) shows it in its own size, to be scrolled. Open, it
// takes the focus and keeps Tab inside; closed, it gives the focus back.

import { html, nothing, render } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import type { AssetId } from '../../../shared/model.ts';
import type { ShownPicture, Snapshot } from '../../../shared/protocol.ts';
import type { StoreDeps, Wire } from '../state/store.ts';
import { focusReturn, keepTabInModals, typed } from '../../shell/focus.ts';
import './shown-picture.css';

export type Picture = Pick<ShownPicture, 'asset' | 'title' | 'text'>;
export interface PictureView {
  open(p: Picture): void;
  close(): void;
  current(): Picture | null;
  /** After it was opened, changed or closed. */
  onChange(fn: () => void): void;
  /** The room for it is another now: a text on a television is laid out anew. */
  refit(): void;
}

/** The id of the last one the GM showed on this tab: a reload, or a restart of the server, does not open it again. */
const LAST = 'dnd3d-shown-last';

/** `tab`: what this tab keeps over a reload. */
export function mountShownPicture(wire: Pick<Wire, 'on'>, url: (id: AssetId) => string, tab: StoreDeps['tab']): PictureView {
  const host = document.createElement('div');
  document.body.appendChild(host);
  let shown: Picture | null = null;
  /** It was the GM who opened it, not the viewer from the journal. */
  let given = false;
  let full = false;
  let failed = false;
  const watchers: Array<() => void> = [];

  const zoom = (): void => {
    full = !full;
    paint();
  };
  function paint(): void {
    const p = shown;
    const asset = p?.asset;
    render(p === null ? nothing : html`<div class="shown-picture" data-modal role="dialog" aria-modal="true" tabindex="-1" aria-label=${p.title || (asset === undefined ? t('Текст') : t('Картинка'))}
      @click=${(e: Event) => { if (e.target === e.currentTarget) close(); }}>
      ${asset === undefined ? nothing : html`<div class=${full ? 'sp-box full' : 'sp-box'} @click=${(e: Event) => { if (e.target === e.currentTarget) close(); }}>
        ${failed ? html`<p class="panel sp-failed">${t('Картинка не загрузилась. Проверьте связь и откройте её из журнала.')}</p>`
          : html`<img src=${url(asset)} alt=${p.title || t('Картинка')} role="button" tabindex="0" aria-pressed=${String(full)}
              title=${full ? t('Уместить на экран') : t('Показать крупно')}
              @error=${() => { failed = true; paint(); }} @click=${zoom} @keydown=${(e: KeyboardEvent) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                zoom();
              }}>`}</div>`}
      ${p.text === undefined ? (p.title ? html`<p class="sp-title">${p.title}</p>` : nothing)
        : html`<article class="panel sp-text">${p.title ? html`<h2>${p.title}</h2>` : nothing}<div class="sp-body">${p.text}</div></article>`}
      <button type="button" class="panel btn sp-close" @click=${close}>${t('Закрыть')}</button>
    </div>`, host);
    fit();
  }
  /**
   * A television scrolls nothing (tv/card.ts): a long text takes smaller letters, down to a floor, until it fits; one of
   * many short lines (a list, verses) then stands in columns.
   */
  function fit(): void {
    const sheet = host.querySelector<HTMLElement>('.sp-text');
    if (sheet === null || !document.documentElement.classList.contains('tv')) return;
    const over = (): boolean => sheet.scrollHeight > sheet.clientHeight;
    const fits = (vh: number, columns: number): boolean => {
      sheet.style.setProperty('--sp-size', `${vh / 10}vh`);
      sheet.style.setProperty('--sp-columns', columns === 1 ? 'auto' : String(columns));
      return !over();
    };
    for (let vh = 30; vh >= 24; vh -= 2) if (fits(vh, 1)) return;
    for (let vh = 30; vh >= 16; vh -= 2) for (let columns = 1; columns <= 4; columns++) if (fits(vh, columns)) return;
  }
  let back: (() => void) | null = null;
  function open(p: Picture): void {
    keepTabInModals();
    if (shown === null) {
      back = focusReturn(() => host);
      addEventListener('resize', fit);
    }
    shown = p;
    given = false;
    full = failed = false;
    paint();
    for (const fn of watchers) fn();
    // the window itself takes the focus, so Tab goes on to its controls; not from a field being typed in, which would lose
    // (and save) what is half typed: there Tab comes in on the next press
    const box = host.querySelector<HTMLElement>('.shown-picture');
    const at = document.activeElement;
    if (box && !box.contains(at) && !(at !== null && typed(at))) box.focus();
  }
  function close(): void {
    if (shown === null) return;
    shown = null;
    removeEventListener('resize', fit);
    paint();
    for (const fn of watchers) fn();
    back?.();
    back = null;
  }

  // before the page's own keys: an overlay of the page keeps them away anyway ([data-modal])
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || shown === null) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }, true);
  // the server sends the last one again to a page that connects anew, which may have had it and closed it; kept here too,
  // for a browser that keeps nothing
  let last = tab.get(LAST);
  wire.on('picture', (p: ShownPicture | null) => {
    // told live, and to a page that connects anew after he took it off
    if (p === null) return given ? close() : undefined;
    if (p.id === last) return;
    last = p.id;
    tab.set(LAST, last);
    open(p);
    given = true;
  });
  // a page sent back to the door of a name shows nothing of the table; what is still up comes again once it is let in
  wire.on('snapshot', (s: Pick<Snapshot, 'door'>) => {
    if (!s.door) return;
    close();
    last = null;
    tab.set(LAST, null);
  });

  return { open, close, current: () => shown, onChange: (fn) => void watchers.push(fn), refit: fit };
}
