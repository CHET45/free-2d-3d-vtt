// The personal key of a player's link (`<site>/#key=<key>`): read from the address once, kept in this browser, taken off
// the address bar so that a screenshot or a shared tab does not carry it. What follows `#` never leaves the browser, so
// the key stands in no log of a tunnel or a proxy; links given before that carried it as `?key=`, and still work.
// `takeKey` is pure: the page hands in the address and the storage.
// Two players may sit at one browser, each in a tab of his own: a tab stays with the player it was opened for, through a
// reload and a change of scene, and the browser keeps the last link opened, for a tab that is opened without one.
// The screen for a television has an address of its own, `<site>/?tv#key=<key>`: the word stays in the address, so that a
// page loaded anew knows itself again, and its key is kept apart, so that a player's page in the same browser stays his.

import { isPlayerKey } from '../../shared/validate/players.ts';

export const KEY_STORE = 'dnd3d-player-key';
export const TV_KEY_STORE = 'dnd3d-tv-key';
/** `<key> <name>`: whom a key let in, for the tab and for the browser. */
export const KEY_OF_STORE = 'dnd3d-player-key-of';

/** Whether an address is of the screen for a television. */
export const tvAddress = (search: string): boolean => new URLSearchParams(search).has('tv');
/** Whether this page is one: it only shows the scene, and nobody holds a mouse there. */
export function onTv(): boolean {
  try {
    return tvAddress(String(globalThis.location?.search ?? ''));
  } catch {
    return false;
  }
}

export interface KeyStore {
  get(name: string): string | null;
  set(name: string, value: string): void;
}

/** What this browser keeps for the page; both throw where storage is refused. */
export const PAGE_STORE: KeyStore = {
  get: (k) => localStorage.getItem(k),
  set: (k, v) => localStorage.setItem(k, v),
};
/** What this tab keeps, a reload over; a tab made as a copy of it begins with the same. */
export const TAB_STORE: KeyStore = {
  get: (k) => sessionStorage.getItem(k),
  set: (k, v) => sessionStorage.setItem(k, v),
};
/** The same where storage is refused (private mode): nothing kept, and what is to be kept lives as long as the page. */
export function kept(store: KeyStore, name: string): string | null {
  try {
    return store.get(name);
  } catch {
    return null;
  }
}
export function keep(store: KeyStore, name: string, value: string): void {
  try {
    store.set(name, value);
  } catch {
    // refused
  }
}

/**
 * `key`: the link's key, else the one of this `tab`, else the one the browser keeps from an earlier link, else null; the
 * tab keeps it from then on. `address`: what the address bar should show
 * now (the same address without `key`), or null when it had no key to take off. A malformed key in the link is taken off
 * too, and never kept.
 */
export function takeKey(href: string, store: KeyStore, tab?: KeyStore): { key: string | null; address: string | null } {
  const url = new URL(href);
  // a television has one link, whatever the tab
  const [place, own] = tvAddress(url.search) ? [TV_KEY_STORE, undefined] : [KEY_STORE, tab];
  const hash = new URLSearchParams(url.hash.slice(1));
  const given = hash.get('key') ?? url.searchParams.get('key');
  const earlier = (): string | null => {
    const found = [own, store].map((s) => (s === undefined ? null : kept(s, place))).find((k) => isPlayerKey(k)) ?? null;
    if (own !== undefined && found !== null) keep(own, place, found);
    return found;
  };
  if (given === null) return { key: earlier(), address: null };
  // written anew only when it had the key: `?tv` would become `?tv=`
  if (url.searchParams.has('key')) url.searchParams.delete('key');
  if (hash.has('key')) {
    hash.delete('key');
    url.hash = hash.toString();
  }
  const address = `${url.pathname}${url.search}${url.hash}`;
  if (!isPlayerKey(given)) return { key: earlier(), address };
  for (const s of [own, store]) if (s !== undefined) keep(s, place, given);
  return { key: given, address };
}

/** The key in what a player pasted: the whole link, or the key alone; null when there is none. */
export function keyInText(text: string): string | null {
  const found = /[#?&]key=([^&#\s]+)/.exec(text)?.[1] ?? text.trim();
  return isPlayerKey(found) ? found : null;
}

/** The page starts anew with this key, as if its link had been opened. */
export function useKey(key: string): void {
  location.hash = `key=${key}`;
  location.reload();
}

/** The personal key of this page: the link's, taken off the address bar and kept, else one kept from an earlier link. */
export function pageKey(): string | null {
  if (held !== undefined) return held;
  let href = '';
  try {
    href = String(location.href ?? '');
  } catch {
    return null;
  }
  if (!href) return null;
  const { key, address } = takeKey(href, PAGE_STORE, TAB_STORE);
  if (address !== null) history.replaceState(history.state, '', address);
  // read once: without storage the key is nowhere but here after the address was cleaned
  held = key;
  // a personal link opened in a tab that shows the table already changes only what follows `#`, which loads nothing
  globalThis.addEventListener?.('hashchange', () => {
    if (!new URLSearchParams(location.hash.slice(1)).has('key')) return;
    if (opened === null) return location.reload();
    const link = takeKey(String(location.href), { get: () => null, set() {} });
    history.replaceState(history.state, '', link.address);
    if (link.key !== null) opened(link.key);
  });
  return key;
}
let held: string | null | undefined;

/** Told of a personal link opened in the tab of this page, in place of a page loaded anew; the key is not kept yet. */
let opened: ((key: string) => void) | null = null;
export function onLinkOpened(fn: typeof opened): void {
  opened = fn;
}

/** The GM gave this player his personal link while he plays: kept as if he had opened it. */
export function keepKey(key: string): void {
  if (!isPlayerKey(key)) return;
  held = key;
  for (const store of [TAB_STORE, PAGE_STORE]) keep(store, KEY_STORE, key);
}

/** The table let this page in by its key as `name`. */
export function keyOf(name: string): void {
  if (!held) return;
  const of = `${held} ${name}`;
  keep(TAB_STORE, KEY_OF_STORE, of);
  if (kept(PAGE_STORE, KEY_STORE) === held) keep(PAGE_STORE, KEY_OF_STORE, of);
}

/**
 * For a page whose key the table refuses: the key this same player came in by in another tab of the browser, his new link;
 * null when there is none. The link of another player is none of this tab's.
 */
export function laterKey(): string | null {
  const [mine, last] = [kept(TAB_STORE, KEY_OF_STORE), kept(PAGE_STORE, KEY_OF_STORE)];
  if (mine === null || last === null) return null;
  const at = last.indexOf(' ');
  const key = last.slice(0, at);
  return isPlayerKey(key) && key !== held && last.slice(at) === mine.slice(mine.indexOf(' ')) && kept(PAGE_STORE, KEY_STORE) === key ? key : null;
}
