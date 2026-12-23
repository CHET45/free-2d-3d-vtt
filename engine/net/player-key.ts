// The personal key of a player's link (`<site>/?key=<key>`): read from the address once, kept in this browser, taken off
// the address bar so that a screenshot or a shared tab does not carry it. `takeKey` is pure: the page hands in the
// address and the storage.

import { isPlayerKey } from '../../shared/validate/players.ts';

export const KEY_STORE = 'dnd3d-player-key';

export interface KeyStore {
  get(name: string): string | null;
  set(name: string, value: string): void;
}

/**
 * `key`: the link's key, else the one kept from an earlier link, else null. `address`: what the address bar should show
 * now (the same address without `key`), or null when it had no key to take off. A malformed key in the link is taken off
 * too, and never kept.
 */
export function takeKey(href: string, store: KeyStore): { key: string | null; address: string | null } {
  const url = new URL(href);
  const given = url.searchParams.get('key');
  let kept: string | null = null;
  try {
    kept = store.get(KEY_STORE);
  } catch {
    // storage refused (private mode): only the link's key, for this page
  }
  if (given === null) return { key: isPlayerKey(kept) ? kept : null, address: null };
  url.searchParams.delete('key');
  const address = `${url.pathname}${url.search}${url.hash}`;
  if (!isPlayerKey(given)) return { key: isPlayerKey(kept) ? kept : null, address };
  try {
    store.set(KEY_STORE, given);
  } catch {
    // the link's key still works for this page
  }
  return { key: given, address };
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
  const { key, address } = takeKey(href, {
    get: (k) => localStorage.getItem(k),
    set: (k, v) => localStorage.setItem(k, v),
  });
  if (address !== null) history.replaceState(history.state, '', address);
  // read once: without storage the key is nowhere but here after the address was cleaned
  held = key;
  return key;
}
let held: string | null | undefined;
