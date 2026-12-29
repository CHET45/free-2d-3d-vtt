// The GM changed the language of the table while this page was open. A browser that chose its language stays as it is. A
// player's page is offered the change by a chip under the status: a press loads the page anew, in the table's language,
// and the cross keeps the page as it is for good. A television has nobody to press: it loads itself anew, once per language.

import { keepLang, lang, type Lang, LANGS, ownLang, reloadPage, t, tableLangStep } from '../../shared/i18n.ts';
import type { Table } from '../table/table.ts';

/** The language a television went for last, in this tab: a page that came back in another one does not try for ever. */
const TRIED_KEY = 'dnd3d:lang-tried';

const tab = {
  get(): string | null {
    try {
      return sessionStorage.getItem(TRIED_KEY);
    } catch {
      return null;
    }
  },
  set(value: string): void {
    try {
      sessionStorage.setItem(TRIED_KEY, value);
    } catch {
      /* private mode: one reload, and the page it brings is in the table's language */
    }
  },
};

export interface TableLangOptions {
  tv: boolean;
  /** Where the chip of the offer goes (the line of notices); none on a television. */
  line?: Element;
  /** The chip came or went: what stands under the notices is placed anew. */
  relayout?(): void;
}

export function followTableLang(table: Table, o: TableLangOptions): void {
  const { store } = table;
  let refused: Lang | null = null;
  let row: HTMLElement | null = null;
  let shown: Lang | null = null;

  const show = (to: Lang | null): void => {
    if (to === shown) return;
    shown = to;
    row?.remove();
    row = null;
    if (to !== null && o.line) {
      row = document.createElement('div');
      row.className = 'net-notices';
      const chip = document.createElement('div');
      chip.className = 'panel net-chip net-lang';
      chip.setAttribute('role', 'status');
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'btn net-lang-go';
      go.setAttribute('lang', to);
      // named in the language it brings, as everywhere a language is offered
      go.textContent = LANGS.find(([id]) => id === to)![1];
      go.addEventListener('click', reloadPage);
      const stay = document.createElement('button');
      stay.type = 'button';
      stay.className = 'btn net-lang-stay';
      stay.textContent = '×';
      stay.title = t('Оставить страницу на этом языке');
      stay.setAttribute('aria-label', stay.title);
      stay.addEventListener('click', () => {
        refused = to;
        // a choice of this browser from now on: the table's language does not ask again
        keepLang();
        settle();
      });
      chip.append(Object.assign(document.createElement('span'), { textContent: t('Ведущий сменил язык стола') }), go, stay);
      row.appendChild(chip);
      o.line.appendChild(row);
    }
    o.relayout?.();
  };

  function settle(): void {
    // before the first snapshot the campaign is nobody's yet
    if (store.phase() !== 'ready') return;
    const to = store.campaign().lang ?? 'ru';
    const step = tableLangStep({ page: lang(), table: to, own: ownLang(), tv: o.tv, refused, tried: tab.get() });
    if (step === 'reload') {
      tab.set(to);
      reloadPage();
      return;
    }
    show(step === 'offer' ? to : null);
  }

  store.on(['campaign', 'phase'], settle);
  settle();
}
