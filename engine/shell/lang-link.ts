// The page in the other language, one press away in the windows a player meets before the table: the menu «⋯» with the
// choice lies behind them, and the first visit is in the table's language, not in his.

import { lang, LANGS, setLang } from '../../shared/i18n.ts';

/** What was typed when the page went for the other language, a key per field, until the next page takes it. In this tab alone. */
const TYPED_KEY = 'dnd3d:typed';

/** The fields of these windows: the nick, the personal link, the name of a new character. */
export type TypedField = 'nick' | 'link' | 'char';

/** Takes what was typed in the field before the page changed its language; with `value`, leaves it for the next page. */
function carried(field: TypedField, value: string | null): string | null {
  try {
    const key = `${TYPED_KEY}:${field}`;
    const was = sessionStorage.getItem(key);
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
    return was;
  } catch {
    return null;
  }
}

/** Puts what was typed in the other language back into the field, once. */
export function retype(field: TypedField, input: HTMLInputElement): void {
  input.value = carried(field, null) || input.value;
}

/** At the table nothing of the windows before it is kept: the personal link is a key. */
export function forgetTyped(): void {
  carried('nick', null);
  carried('link', null);
}

/** A button named in the language it brings. `input`: the field on the screen whose text goes over to the page in that language. */
export function langLink(field: TypedField, input: () => HTMLInputElement | null): HTMLButtonElement {
  const [id, name] = LANGS.find(([l]) => l !== lang())!;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn link lang-link';
  b.setAttribute('lang', id);
  b.textContent = name;
  b.addEventListener('click', () => {
    const typed = input();
    if (typed) carried(field, typed.value);
    setLang(id);
  });
  return b;
}
