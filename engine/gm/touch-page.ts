// Whether the GM's page is pressed with a finger: a tablet or a phone. There what a computer has on Shift, Alt, the wheel and
// the keys stands on buttons (touch.ts); a page with a mouse never shows them.

import { PHONE } from '../shell/phone.ts';

const FINGER = '(pointer: coarse)';
const query = (q: string): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia(q) : null);

export const touchPage = (): boolean => query(FINGER)?.matches === true;

/** Calls `fn` when the page may have become a finger's or a mouse's, and a tablet's or a phone's: a mouse plugged in, a phone turned. */
export function onTouchPage(fn: () => void): () => void {
  const list = [query(FINGER), query(PHONE)];
  for (const q of list) q?.addEventListener?.('change', fn);
  return () => {
    for (const q of list) q?.removeEventListener?.('change', fn);
  };
}
