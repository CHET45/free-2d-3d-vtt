// «Показать код» beside a link of the table: the QR code of it (qr.ts), for the camera of a phone. A link of a player or
// of the television is a key, so the code stands on the screen only after a press, one at a time over the whole console,
// and goes after a minute, with the press on another one, with a new key or address, and with the section «Игроки» out of sight.

import { html, nothing } from 'lit-html';
import type { Tpl } from '../table/ui/view.ts';
import { qrCode } from './qr.ts';
import { t } from '../../shared/i18n.ts';

/** The link whose code is on the screen. */
let shown: string | null = null;
const watchers = new Set<() => void>();

/** A code left on the screen goes away by itself: who comes by later has no business with it. */
export const CODE_MS = 60_000;
let away: ReturnType<typeof setTimeout> | undefined;

function show(link: string | null): void {
  if (link === shown) return;
  shown = link;
  clearTimeout(away);
  if (link !== null) away = setTimeout(hideCode, CODE_MS);
  for (const fn of watchers) fn();
}

export const hideCode = (): void => show(null);

/** After the code on the screen changed: whoever draws one of the links draws again. */
export function onCode(fn: () => void): () => void {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

/** The link opens nothing on another device: it names this computer itself. */
export const ownOnly = (link: string): boolean => /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/i.test(link);

/** The code opens under its link, and on a phone that is past the edge of the screen. */
function press(e: Event, link: string | null): void {
  const item = (e.currentTarget as HTMLElement).closest('.gm-item');
  show(link);
  if (link !== null) window.setTimeout(() => item?.querySelector('.gm-code')?.scrollIntoView?.({ block: 'nearest' }), 60);
}

export const codeButton = (link: string): Tpl => {
  const on = shown === link;
  return html`<button class="btn gm-code-open" type="button" aria-expanded=${on ? 'true' : 'false'}
    title=${t('QR-код: телефон или планшет откроет ссылку камерой')} @click=${(e: Event) => press(e, on ? null : link)}>${on ? t('Скрыть код') : t('Показать код')}</button>`;
};

/** The light border a camera needs around the code, in modules. */
const BORDER = 4;

/** The code of the link while it is the shown one, with `says` under it; `near`: the link works in the home network only. */
export function codeView(link: string, says: string, near: boolean): Tpl {
  if (shown !== link) return nothing;
  if (ownOnly(link)) {
    return html`<div class="gm-code"><p class="gm-hint">${t('Эта ссылка открывается только на этом компьютере: с телефона по коду за стол не попасть.')}</p></div>`;
  }
  const cells = qrCode(link);
  if (cells === null) return html`<div class="gm-code"><p class="gm-hint">${t('Ссылка слишком длинная для кода: скопируйте её.')}</p></div>`;
  const side = cells.length + 2 * BORDER;
  const dark = cells.flatMap((row, y) => row.flatMap((d, x) => (d ? [`M${x + BORDER} ${y + BORDER}h1v1h-1z`] : []))).join('');
  return html`<div class="gm-code">
    <svg class="gm-code-pic" viewBox=${`0 0 ${side} ${side}`} role="img" aria-label=${t('QR-код ссылки')} shape-rendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff"></rect><path fill="#000" d=${dark}></path></svg>
    <p class="gm-hint">${says}${near ? ` ${t('Устройство должно быть в той же домашней сети.')}` : ''}</p>
  </div>`;
}
