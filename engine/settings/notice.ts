// engine/settings/notice.ts
// Telling the player that the browser draws without the video card (software.ts): the game will be slow, and what
// helps. A card at the top of the screen once the page has loaded, until the player closes it (kept in the browser,
// so it is not shown again); the same words stay in the panel «Настройки» (panel.ts) for as long as it lasts. It never
// stands in the way: no veil, nothing waits for it, the scene takes every press outside the card.

import { html, render, type TemplateResult } from 'lit-html';
import type { KeyValue } from '../shell/prefs.ts';
import './quality.css';
import { t } from '../../shared/i18n.ts';

/** Kept in localStorage once the player closed the card. */
export const NOTICE_KEY = 'dnd3d-no-gpu-notice';

export const NOTICE_TITLE = t('Браузер рисует без видеокарты');

/** What helps, in the player's words: the switch of Chrome and Edge, the driver, a remote desktop or a virtual machine. */
export function softwareHelp(): TemplateResult {
  return html`<ul class="sh-nogpu-list">
    <li>${t('В Chrome или Edge: Настройки → Система → включите «Использовать аппаратное ускорение (при наличии)» и перезапустите браузер.')}</li>
    <li>${t('Обновите драйвер видеокарты.')}</li>
    <li>${t('В удалённом рабочем столе и в виртуальной машине видеокарты нет: откройте игру прямо на своём компьютере.')}</li>
  </ul>`;
}

/** The line of the panel «Настройки». */
export function softwareNote(): TemplateResult {
  return html`<div class="sh-q-note sh-q-gov sh-nogpu-note" role="note">
    <b>${NOTICE_TITLE}</b>${t(', поэтому игра идёт медленно. Из качества графики лучше всего подходит «Минимальное». Что помогает ещё:')}
    ${softwareHelp()}
  </div>`;
}

/** Whether the card is still to be shown on this browser. */
export function noticeWanted(kv: KeyValue): boolean {
  try {
    return kv.get(NOTICE_KEY) === null;
  } catch {
    return true;
  }
}

/**
 * Shows the card in `parent` (default: the page's body) unless the player closed it before; returns its remover.
 * `onClose` after the player closed it.
 */
export function showSoftwareNotice(kv: KeyValue, parent: HTMLElement = document.body, onClose: () => void = () => {}): () => void {
  if (!noticeWanted(kv)) return () => {};
  const box = document.createElement('div');
  box.className = 'panel sh-nogpu';
  box.setAttribute('role', 'status');
  const remove = () => box.remove();
  const close = () => {
    try {
      kv.set(NOTICE_KEY, '1');
    } catch {
      // shown again on the next load then
    }
    remove();
    onClose();
  };
  render(html`
    <button type="button" class="btn sh-nogpu-x" aria-label=${t('Закрыть')} title=${t('Закрыть')} @click=${close}>×</button>
    <div class="sh-nogpu-title">${NOTICE_TITLE}</div>
    <p class="sh-nogpu-text">${t('Поэтому игра будет идти медленно. Что помогает:')}</p>
    ${softwareHelp()}
    <div class="sh-nogpu-foot"><button type="button" class="btn sh-nogpu-ok" @click=${close}>${t('Понятно')}</button>
      <span>${t('Это же написано в «⋯» → «Настройки».')}</span></div>`, box);
  parent.appendChild(box);
  return remove;
}
