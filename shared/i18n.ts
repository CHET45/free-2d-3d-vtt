// The words of the interface in another language. The Russian text in the code is the key: `t('Войти')` gives «Enter» on
// an English page and itself on a Russian one or where nobody has translated it yet. A phrase with values is a tagged
// template, t`Не больше ${n}`: its key is «Не больше {0}», and a translation puts {0} where it belongs. For a number a
// translation may choose the word: «{0} {0|figure|figures}».
//
// The language is known when this module is first read, before any text is made: the address (`?lang=en`, which is
// remembered), then what this browser chose, then the language the server wrote into the page (the campaign's setting),
// then Russian. Another choice loads the page anew. Under Node it is Russian: the server's words are not translated here.
// Never a text of the people at the table: names, notes, abilities.

import { EN } from './lang/en.ts';

export const LANG_IDS = ['ru', 'en'] as const;
export type Lang = (typeof LANG_IDS)[number];
/** The languages under their own names, for a choice. */
export const LANGS: ReadonlyArray<readonly [Lang, string]> = [['ru', 'Русский'], ['en', 'English']]; // lang: as is
export const LANG_KEY = 'dnd3d:lang';

export const isLang = (v: unknown): v is Lang => (LANG_IDS as readonly unknown[]).includes(v);

/** @param o.search the address's part from «?»; `kept`: this browser's choice; `page`: the lang of the page's html */
export function chooseLang(o: { search?: string; kept?: string | null; page?: string }): Lang {
  const asked = new URLSearchParams(o.search ?? '').get('lang');
  return [asked, o.kept, o.page].find(isLang) ?? 'ru';
}

const CHOICE = /\{(\d+)\|([^|{}]*)\|([^{}]*)\}/g;
const SLOT = /\{(\d+)\}/g;

/** The function `t` over a dictionary; null: every text stays as it is. */
export function createT(words: () => Readonly<Record<string, string>> | null) {
  const fill = (text: string, values: readonly unknown[]): string => text
    .replace(CHOICE, (_, i: string, one: string, many: string) => (Number(values[Number(i)]) === 1 ? one : many))
    .replace(SLOT, (_, i: string) => String(values[Number(i)] ?? ''));
  return (text: string | TemplateStringsArray, ...values: unknown[]): string => {
    const dict = words();
    const known = (key: string): string | undefined => (dict && Object.hasOwn(dict, key) ? dict[key] : undefined);
    if (typeof text === 'string') return known(text) ?? text;
    const found = dict && known(text.reduce((s, part, i) => `${s}{${i - 1}}${part}`));
    // no translation: the template as written, whatever braces its values carry
    return found ? fill(found, values) : text.reduce((s, part, i) => s + String(values[i - 1]) + part);
  };
}

/** What of a browser this file touches: the server and the tests read it too, without the types of a page. */
const page = globalThis as {
  document?: { documentElement?: { lang: string } };
  location?: { href: string; search: string; reload(): void; replace(url: string): void };
  localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void };
};
const kept = (): string | null => {
  try {
    return page.localStorage?.getItem(LANG_KEY) ?? null;
  } catch {
    return null;
  }
};

const here: Lang = page.document === undefined ? 'ru'
  : chooseLang({ search: page.location?.search, kept: kept(), page: page.document.documentElement?.lang });
let words: Record<string, string> | null = here === 'en' ? { ...EN } : null;
if (page.document?.documentElement) page.document.documentElement.lang = here;
if (here !== kept() && isLang(new URLSearchParams(page.location?.search ?? '').get('lang'))) {
  try {
    page.localStorage?.setItem(LANG_KEY, here);
  } catch {
    /* the address says it again next time */
  }
}

/** The language of this page. */
export const lang = (): Lang => here;
export const t = createT(() => words);

/** Words of a part that is not in every bundle (the GM's, engine/gm/lang/en.ts): before the first text of that part. */
export function addWords(more: Readonly<Record<string, string>>): void {
  if (words) words = { ...words, ...more };
}

/** Another language for this browser: kept, and the page starts anew in it. */
export function setLang(to: Lang): void {
  const { location } = page;
  if (!location) return;
  try {
    page.localStorage?.setItem(LANG_KEY, to);
  } catch {
    /* private mode: the address carries it */
  }
  const url = new URL(location.href);
  if (url.searchParams.has('lang') || kept() !== to) url.searchParams.set('lang', to);
  if (url.href === location.href) location.reload();
  else location.replace(url.href);
}
