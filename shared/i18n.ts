// The words of the interface in another language. The Russian text in the code is the key: `t('Войти')` gives «Enter» on
// an English page and itself on a Russian one or where nobody has translated it yet. A phrase with values is a tagged
// template, t`Не больше ${n}`: its key is «Не больше {0}», and a translation puts {0} where it belongs. For a number a
// translation may choose the word: «{0} {0|figure|figures}».
//
// The language is known when this module is first read, before any text is made: the address (`?lang=en`, which is
// remembered), then what this browser chose, then the language the server wrote into the page (the table's, a setting of the campaign),
// then Russian. Another choice loads the page anew. Under Node it is Russian: the server's words are not translated here.
// Never a text of the people at the table: names, notes, abilities.

import { EN } from './lang/en.ts';
import { STARTER_EN, STARTER_IDS, STARTER_TITLES } from './lang/starter-en.ts';
import type { BothWords } from './protocol/relay.ts';
import { starter } from './starter.ts';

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

const fill = (text: string, values: readonly unknown[]): string => text
  .replace(CHOICE, (_, i: string, one: string, many: string) => (Number(values[Number(i)]) === 1 ? one : many))
  .replace(SLOT, (_, i: string) => String(values[Number(i)] ?? ''));

export type Say = (text: string | TemplateStringsArray, ...values: unknown[]) => string;

/** The function `t` over a dictionary; null: every text stays as it is. */
export function createT(words: () => Readonly<Record<string, string>> | null): Say {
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
/** Every dictionary this page has read, whatever its language: `bothWords` looks there. */
const read: Array<Readonly<Record<string, string>>> = [EN];
if (here === 'en') starter.use(STARTER_EN, { ids: STARTER_IDS, titles: STARTER_TITLES });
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
/** How dates and long numbers are written on this page. */
export const locale = (): string => (here === 'en' ? 'en-GB' : 'ru-RU');
/** A number as a person reads it: «1,5» in Russian, 1.5 in English. */
export const decimal = (n: number | string): string => (here === 'en' ? String(n) : String(n).replace('.', ','));
export const t = createT(() => words);
/**
 * A title that goes to pages of either language: the Russian text of the code with its English one. The GM's page sends the
 * title of a hidden thing so, and its words reach a player only with the thing.
 */
export const bothWords = (text: string): BothWords => ({ ru: text, en: read.find((d) => Object.hasOwn(d, text))?.[text] ?? text });
/** What a title is called on this page: `titles` when it came in both languages, else as it was written. */
export const titleHere = (o: { title: string; titles?: BothWords }): string => o.titles?.[here] ?? o.title;
/** For what the server says (`msg` of a refusal): never for a text of the people at the table. */
export const heard = createHeard(() => words, starter.word);

/** «больше {0} слагаемых» as it looks filled in: what stands in the places, or null. */
function valuesIn(key: string, text: string): string[] | null {
  const parts = key.split(/\{(\d+)\}/);
  const order = parts.filter((_, i) => i % 2 === 1).map(Number);
  const found = new RegExp(`^${parts.map((p, i) => (i % 2 ? '(.*?)' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')}$`, 's').exec(text);
  if (!found) return null;
  const values: string[] = [];
  order.forEach((n, i) => (values[n] = found[i + 1]));
  return values;
}

/** A sentence put after a colon: it begins small, but for an abbreviation. */
export const afterColon = (text: string): string => (/^\p{Lu}(?!\p{Lu})/u.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

/**
 * The function `heard` over a dictionary: a sentence of the server, which speaks Russian, by the phrase it was made from.
 * `named`: the names of the starter content, which stand inside such sentences.
 */
export function createHeard(words: () => Readonly<Record<string, string>> | null, named: (text: string) => string | undefined = () => undefined) {
  // a phrase with little text of its own («{0}: {1}») would take any sentence for itself; a word at the start holds it better
  const own = (key: string) => key.replace(/\{\d+\}/g, '').replace(/[^А-Яа-яЁёA-Za-z«»]/g, '').replace(/[«»]/g, '__').length;
  // «{0} байт»: a number with its unit, and nothing but a number may stand there
  const unit = (key: string) => /^\{0\} [А-Яа-яЁё]+$/.test(key);
  let from: unknown = null;
  let phrases: string[] = [];
  /** What stands in a phrase: a sentence of its own began with a capital before it was put after a colon. */
  const within = (text: string): string => {
    const said = hear(text);
    if (said !== text || !/^\p{Ll}/u.test(text)) return said;
    const whole = text[0].toUpperCase() + text.slice(1);
    const known = hear(whole);
    return known === whole ? text : afterColon(known);
  };
  const hear = (text: string): string => {
    const dict = words();
    if (!dict) return text;
    if (Object.hasOwn(dict, text)) return dict[text];
    const name = named(text);
    if (name !== undefined) return name;
    if (from !== dict) {
      from = dict;
      phrases = Object.keys(dict).filter((k) => /\{\d+\}/.test(k) && own(k) >= (unit(k) ? 1 : /^[{ ]/.test(k) ? 5 : 2)).sort((a, b) => own(b) - own(a) || b.length - a.length);
    }
    // «/things/0: …», «character.json: …», «tables/a.json:3:4 /turn [ref] …»: a place in a file is no part of the sentence after
    // it, or «{0}, а здесь {1}» would take the place and half of the sentence for its first value
    const place = /^(\s*(?:[\w#-]*[./][\w./#-]*: |[^[\]]* \[[a-z-]+\] ))(.+)$/s.exec(text);
    if (place) {
      const rest = hear(place[2]);
      if (rest !== place[2]) return place[1] + rest;
    }
    // «spark: …»: an id before a sentence, which a longer phrase may know as its first value
    const word = /^(\s*[\w#-]+: )(.+)$/s.exec(text);
    if (word && Object.hasOwn(dict, word[2])) return word[1] + dict[word[2]];
    for (const key of phrases) {
      const values = valuesIn(key, text);
      if (values && unit(key) && own(key) < 6 && !/^[\d\s.,]+$/.test(values[0])) continue;
      if (values) return fill(dict[key], values.map((v) => v.split('\n').map(within).join('\n')));
    }
    return word ? word[1] + hear(word[2]) : text;
  };
  return hear;
}

/** Words of a part that is not in every bundle (the GM's, engine/gm/lang/en.ts): before the first text of that part. */
export function addWords(more: Readonly<Record<string, string>>): void {
  read.push(more);
  if (words) words = { ...words, ...more };
}

/** This browser stays with the language it shows now, whatever the table's becomes. */
export function keepLang(): void {
  try {
    if (!isLang(kept())) page.localStorage?.setItem(LANG_KEY, here);
  } catch {
    /* private mode: the page follows the table */
  }
}

/** Whether this browser named its language itself, in the menu or in the address: the table's does not move its pages then. */
export const ownLang = (): boolean => isLang(kept()) || isLang(new URLSearchParams(page.location?.search ?? '').get('lang'));

export type TableLangStep = 'stay' | 'offer' | 'reload';
/**
 * What an open page does when the table speaks another language than it shows. A browser with a choice of its own stays; a
 * television, where nobody types, starts anew, once per language; a player is offered the change, until he says no to it.
 * @param o.page the language the page shows; `table`: the campaign's; `refused`, `tried`: the language already said no to, already reloaded for
 */
export function tableLangStep(o: { page: Lang; table: Lang; own: boolean; tv: boolean; refused?: string | null; tried?: string | null }): TableLangStep {
  if (o.own || o.page === o.table) return 'stay';
  if (o.tv) return o.tried === o.table ? 'stay' : 'reload';
  return o.refused === o.table ? 'stay' : 'offer';
}

/** The page anew, at the same address: a browser without a choice of its own comes back in the language of the table. */
export function reloadPage(): void {
  page.location?.reload();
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
