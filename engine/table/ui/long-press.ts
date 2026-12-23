// A finger held on a button is its right click. Android sends `contextmenu` for it by itself, an iPhone and an iPad never
// do: this makes one, at the place of the finger, and swallows the click that follows the release.

import { HOLD_MS, TAP_TOUCH_PX } from '../../input-core.ts';

/** Listens on `host` for fingers held on what `of` finds under them; the element hears a `contextmenu`. */
export function longPress(host: HTMLElement, of: (target: EventTarget | null) => Element | null): () => void {
  let held: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** The menu came: the release of that finger is no click. */
  let spent = false;
  let mouse = true;

  const drop = (): void => {
    if (held) clearTimeout(held.timer);
    held = null;
  };
  const down = (e: PointerEvent): void => {
    drop();
    spent = false;
    mouse = e.pointerType === 'mouse';
    const el = mouse ? null : of(e.target);
    if (!el) return;
    const timer = setTimeout(() => {
      held = null;
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }));
    }, HOLD_MS);
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, timer };
  };
  const move = (e: PointerEvent): void => {
    if (held && e.pointerId === held.id && Math.hypot(e.clientX - held.x, e.clientY - held.y) > TAP_TOUCH_PX) drop();
  };
  // the browser's own one, or the one above: either way the other must not follow
  const menu = (e: Event): void => {
    if (mouse || !of(e.target)) return;
    drop();
    spent = true;
  };
  const click = (e: Event): void => {
    if (!spent) return;
    spent = false;
    e.preventDefault();
    e.stopPropagation();
  };
  const on: Array<[string, (e: never) => void, boolean]> = [
    ['pointerdown', down, false], ['pointermove', move, false], ['pointerup', drop, false], ['pointercancel', drop, false],
    ['contextmenu', menu, true], ['click', click, true],
  ];
  for (const [type, fn, capture] of on) host.addEventListener(type, fn as EventListener, { capture });
  return () => {
    drop();
    for (const [type, fn, capture] of on) host.removeEventListener(type, fn as EventListener, { capture });
  };
}
