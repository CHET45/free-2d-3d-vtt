// A line of the panels cut with «…» is read whole: a mouse over it gets it as the hint of the browser, a finger held on it
// as a line of the page. A line that has a hint of its own keeps it for the mouse; the finger reads the line itself.

import { longPress } from './long-press.ts';

/** From what is under the pointer up to the line that is cut, no farther: the panels round it are cut by their design. */
const DEEP = 3;

/** A finger held here opens something of its own (hotbar.ts). */
const HELD = '.sl[data-i], .more-row';

/** The cut line under the pointer, or null. */
export function cutLine(target: EventTarget | null, style: (el: Element) => { textOverflow: string } = (el) => getComputedStyle(el)): HTMLElement | null {
  let el = target as HTMLElement | null;
  for (let i = 0; i < DEEP && typeof el?.closest === 'function'; i++, el = el.parentElement) {
    // a line that fits is measured in whole pixels: one over is a rounding
    if (el.scrollWidth > el.clientWidth + 1 && el.localName !== 'input' && style(el).textOverflow === 'ellipsis') return el;
  }
  return null;
}

const wholeOf = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

/** On the page under `root`; `say` shows a line. Returns the removal. */
export function readCutLines(root: HTMLElement, say: (text: string) => void): () => void {
  let finger = false;
  const ofFinger = (at: EventTarget | null): HTMLElement | null => ((at as Element | null)?.closest?.(HELD) ? null : cutLine(at));
  /** The hints given here, not by the page: they go with the line that needed them. */
  const given = new WeakMap<HTMLElement, string>();
  const over = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    const el = cutLine(e.target);
    if (!el) return;
    const own = el.closest('[title]') as HTMLElement | null;
    if (own && (own !== el || given.get(el) !== el.getAttribute('title'))) return;
    const text = wholeOf(el);
    given.set(el, text);
    el.setAttribute('title', text);
  };
  const down = (e: PointerEvent): void => {
    finger = e.pointerType !== 'mouse';
  };
  const menu = (e: Event): void => {
    if (!finger || e.defaultPrevented) return;
    const el = ofFinger(e.target);
    if (!el) return;
    e.preventDefault();
    say(wholeOf(el));
  };
  root.addEventListener('pointerover', over);
  root.addEventListener('pointerdown', down, { capture: true });
  root.addEventListener('contextmenu', menu);
  const offHold = longPress(root, ofFinger);
  return () => {
    offHold();
    root.removeEventListener('pointerover', over);
    root.removeEventListener('pointerdown', down, { capture: true });
    root.removeEventListener('contextmenu', menu);
  };
}
