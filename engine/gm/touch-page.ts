// Whether the GM's page is on a tablet: pressed with a finger, and not a phone. There what a computer has on Shift, Alt, the
// wheel and the keys stands on buttons (touch.ts); a page with a mouse never shows them.

import { isPhone, PHONE } from '../shell/phone.ts';

const FINGER = '(pointer: coarse)';
const query = (q: string): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia(q) : null);

export const touchPage = (): boolean => query(FINGER)?.matches === true && !isPhone();

/** Calls `fn` when the page may have become a tablet's or stopped being one: a mouse plugged in, a window made narrow. */
export function onTouchPage(fn: () => void): () => void {
  const list = [query(FINGER), query(PHONE)];
  for (const q of list) q?.addEventListener?.('change', fn);
  return () => {
    for (const q of list) q?.removeEventListener?.('change', fn);
  };
}
