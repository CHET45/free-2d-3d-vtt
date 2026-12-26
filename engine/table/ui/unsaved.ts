// What a person typed and the table did not take (the GM closed the sheets, the character went to another player or is
// deleted): the text stands on the page to be copied until he closes the card. More of it goes into the same card. Left by the
// player before, it is told of alone, and read only by who asks for it.

import { html, nothing, render } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import './unsaved.css';

export interface Unsaved {
  show(texts: readonly string[], why: string): void;
  /** The page is another player's now: `texts` were not sent, nor, if `short`, edits not worth copying. */
  leave(texts: readonly string[], short: boolean): void;
  /** Runs `then` once the card is closed; at once without one. */
  whenRead(then: () => void): void;
}

export function mountUnsaved(): Unsaved {
  const host = document.createElement('div');
  document.body.appendChild(host);
  let texts: string[] = [];
  let why = '';
  let said: string | null = null;
  let after: (() => void) | null = null;
  /** What is here was typed by the player before; `hidden`: nobody asked to read it yet. */
  let left: { hidden: boolean; short: boolean } | null = null;
  const empty = (): boolean => texts.length === 0 && left === null;

  const close = (): void => {
    texts = [];
    left = null;
    paint();
    after?.();
    after = null;
  };
  const copy = async (): Promise<void> => {
    try {
      // there is none on a page over plain http
      await navigator.clipboard.writeText(texts.join('\n\n'));
      said = t('Скопировано');
    } catch {
      const field = host.querySelector('textarea');
      field?.focus();
      field?.select();
      said = t('Текст выделен: скопируйте его сами');
    }
    paint();
  };
  const reveal = (): void => {
    left = { hidden: false, short: left?.short === true };
    paint();
  };
  function paint(): void {
    const short = t('Короткие правки прежнего игрока не сохранились');
    if (left !== null && (left.hidden || texts.length === 0)) {
      render(html`<div class="panel unsaved" role="alertdialog" aria-labelledby="unsaved-title">
        <h3 id="unsaved-title">${texts.length > 0 ? t('Остался несохранённый текст прежнего игрока') : short}</h3>
        ${texts.length > 0 && left.short ? html`<p>${short}</p>` : nothing}
        <div class="unsaved-row">${texts.length > 0 ? html`<button class="btn" type="button" @click=${reveal}>${t('Показать')}</button>` : nothing}
          <button class="btn primary" type="button" @click=${close}>${t('Закрыть')}</button></div>
      </div>`, host);
      return;
    }
    render(texts.length === 0 ? nothing : html`<div class="panel unsaved" role="alertdialog" aria-labelledby="unsaved-title">
      <h3 id="unsaved-title">${t('Этот текст не сохранился')}</h3>
      <p>${why} ${t('Скопируйте текст, чтобы не набирать заново.')}</p>
      <textarea class="inp" readonly rows="4" aria-label=${t('Несохранённый текст')} .value=${texts.join('\n\n')}></textarea>
      <div class="unsaved-row">${said === null ? nothing : html`<span class="muted" role="status">${said}</span>`}
        <button class="btn primary" type="button" @click=${() => void copy()}>${t('Скопировать')}</button>
        <button class="btn" type="button" @click=${close}>${t('Закрыть')}</button></div>
    </div>`, host);
  }
  return {
    whenRead(then) {
      if (empty()) then();
      else after = then;
    },
    leave(more, short) {
      if (empty() && more.length === 0 && !short) return;
      texts = [...new Set([...texts, ...more])];
      why = '';
      said = null;
      left = { hidden: true, short: short || left?.short === true };
      paint();
    },
    show(more, reason) {
      const fresh = more.filter((x) => !texts.includes(x));
      if (fresh.length === 0) return;
      // the same field sent again with more in it: the longer text alone
      texts = [...texts.filter((x) => !fresh.some((y) => y.startsWith(x))), ...fresh];
      why = reason;
      said = null;
      paint();
    },
  };
}
