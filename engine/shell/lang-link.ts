// The page in the other language, one press away in the windows a player meets before the table: the menu «⋯» with the
// choice lies behind them, and the first visit is in the table's language, not in his.

import { lang, LANGS, setLang } from '../../shared/i18n.ts';

/** What was typed when the page went for the other language, until the next page takes it. */
const TYPED_KEY = 'dnd3d:typed';

function carried(value: string | null): string | null {
  try {
    const was = sessionStorage.getItem(TYPED_KEY);
    if (value === null) sessionStorage.removeItem(TYPED_KEY);
    else sessionStorage.setItem(TYPED_KEY, value);
    return was;
  } catch {
    return null;
  }
}

/** A button named in the language it brings. `input`: a field whose text goes over to the page in that language. */
export function langLink(input?: HTMLInputElement): HTMLButtonElement {
  const [id, name] = LANGS.find(([l]) => l !== lang())!;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn link lang-link';
  b.setAttribute('lang', id);
  b.textContent = name;
  if (input) input.value = carried(null) || input.value;
  b.addEventListener('click', () => {
    if (input) carried(input.value);
    setLang(id);
  });
  return b;
}
