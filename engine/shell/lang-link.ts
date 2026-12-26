// The page in the other language, one press away in the windows a player meets before the table: the menu «⋯» with the
// choice lies behind them, and the first visit is in the table's language, not in his.

import { lang, LANGS, setLang } from '../../shared/i18n.ts';

/** A button named in the language it brings. */
export function langLink(): HTMLButtonElement {
  const [id, name] = LANGS.find(([l]) => l !== lang())!;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn link lang-link';
  b.setAttribute('lang', id);
  b.textContent = name;
  b.addEventListener('click', () => setLang(id));
  return b;
}
