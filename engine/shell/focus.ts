// engine/shell/focus.ts
// Focus for keyboard players: the first control of an opened box, the way back to what opened it, and Tab kept inside a
// window over everything ([aria-modal="true"]: the lobby, a shown picture, the help card, the reload layer).

const CONTROLS = 'button, a[href], input, select, textarea, summary, [tabindex]';

/** A field that takes typed text. */
export const typed = (el: Element): boolean => el.localName === 'textarea'
  || (el.localName === 'input' && !/^(button|checkbox|radio|range|color|file|submit|reset)$/.test((el as HTMLInputElement).type));

/** A finger's screen: a text field focused unasked raises the on-screen keyboard. */
const coarse = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** What is typed next replaces what `field` holds. Not on a finger's screen: there the keyboard would cover the box unasked. */
export function typeInto(field: HTMLInputElement): void {
  if (coarse()) return;
  field.focus();
  field.select();
}

/** A radio Tab skips: one of its group is checked, or it is not the group's first. */
const otherRadio = (el: HTMLElement, root: Element): boolean => {
  const name = el.getAttribute('name');
  if (el.localName !== 'input' || el.getAttribute('type') !== 'radio' || !name || (el as HTMLInputElement).checked) return false;
  const group = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter((r) => r.getAttribute('name') === name);
  return group.some((r) => r.checked) || group[0] !== el;
};

/**
 * The controls Tab reaches inside `root`, in document order: not disabled, not hidden, not inert, not tabindex −1; of a
 * group of radios the checked one (or the first).
 */
export function tabbables(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) =>
    !(el as HTMLButtonElement).disabled
    && !otherRadio(el, root)
    && el.getAttribute('tabindex') !== '-1'
    && !(el instanceof HTMLInputElement && el.type === 'hidden')
    && !el.closest('[hidden], [inert]')
    // what CSS hides (display: none) has no box: focus() would do nothing there
    && (typeof el.getClientRects !== 'function' || el.getClientRects().length > 0));
}

/** Focuses the first control inside `root`; true when there was one. */
export function focusFirst(root: Element): boolean {
  const first = tabbables(root)[0];
  if (!first) return false;
  first.focus();
  return true;
}

/**
 * Remembers what has the focus now; the returned function gives it back, when that element is still on the page and
 * the focus is lost (on the body) or inside `inside` (the box that is closing). A press elsewhere keeps its own focus.
 */
export function focusReturn(inside?: () => Element | null): () => void {
  const back = document.activeElement;
  return () => {
    if (!(back instanceof HTMLElement) || !back.isConnected || back === document.body) return;
    // a tap that closes a window over a field left behind would raise the on-screen keyboard
    if (typed(back) && coarse()) return;
    const now = document.activeElement;
    const box = inside?.() ?? null;
    if (now === null || now === document.body || (box !== null && box.contains(now))) back.focus();
  };
}

/** A window's place in the stack of the page: its z-index, 0 when it has none or the page has no styles. */
const layer = (el: Element): number => {
  const z = typeof getComputedStyle === 'function' ? Number.parseInt(getComputedStyle(el).zIndex, 10) : NaN;
  return Number.isFinite(z) ? z : 0;
};

/** The window over everything that has the keys now: the one on top (a shown picture over the lobby), else the last open. */
export function topModal(): HTMLElement | null {
  // the help card stays marked while a window over it hides it by CSS: no box, no keys
  const open = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter((el) => !el.closest('[hidden]')
    && (typeof el.getClientRects !== 'function' || el.getClientRects().length > 0));
  let top: HTMLElement | null = null;
  for (const el of open) if (top === null || layer(el) >= layer(top)) top = el;
  return top;
}

/** Tab and Shift+Tab inside the top window: past its last control to its first and back. */
export function keepTab(e: KeyboardEvent): void {
  if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
  const modal = topModal();
  if (!modal) return;
  const list = tabbables(modal);
  if (!list.length) {
    e.preventDefault();
    return;
  }
  const at = document.activeElement;
  const i = at instanceof HTMLElement ? list.indexOf(at) : -1;
  const inside = at instanceof Node && modal.contains(at);
  let next: HTMLElement | null = null;
  // from outside, or from the window itself (it took the focus as it opened): its first control, or its last
  if (!inside || i < 0) next = e.shiftKey ? list[list.length - 1] : list[0];
  else if (e.shiftKey && i === 0) next = list[list.length - 1];
  else if (!e.shiftKey && i === list.length - 1) next = list[0];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

let kept = false;
/** Once per page: Tab stays inside the top window over everything. */
export function keepTabInModals(): void {
  if (kept) return;
  kept = true;
  document.addEventListener('keydown', keepTab, true);
}
