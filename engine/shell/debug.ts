// engine/shell/debug.ts
// window.__shell under ?debug, on both pages (app.ts installs it): the hit audit of the HUD and rectangles for the
// record of an acceptance. hits() finds every control that a real pointer cannot reach at its centre, because
// something else (a region, a panel, a toast) is drawn over it or takes the press in its place.

/** What counts as a control: what a person presses or types into. */
export const CONTROLS = 'button, input, select, textarea, [role="button"], [tabindex="0"]';

export interface Hit {
  /** The control, as a selector that finds it again. */
  el: string;
  /** The centre of its box, in CSS px of the window. */
  at: [number, number];
  /** What a press at that point reaches instead; null outside the window. */
  got: string | null;
  /** Its words (aria-label, title or text), to tell it in a record. */
  text: string;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

type Style = Pick<CSSStyleDeclaration, 'visibility' | 'opacity' | 'overflowX' | 'overflowY'> & { position?: string };

/** The browser, or a test's stand-in for it. */
export interface HitEnv {
  at(x: number, y: number): Element | null;
  style(el: Element): Style;
}

export interface ShellDebug {
  hits(): Hit[];
  rects(selectors: string | string[]): Record<string, Box | null>;
}

const browser = (): HitEnv => ({
  at: (x, y) => document.elementFromPoint(x, y),
  style: (el) => getComputedStyle(el),
});

const esc = (s: string): string => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, (c) => `\\${c}`));

/** A selector that finds `el` again: the path from the nearest element with an id, or from the root. */
export function selectorOf(el: Element): string {
  const steps: string[] = [];
  for (let n: Element | null = el; n && n.nodeType === 1; n = n.parentElement) {
    if (n.id) {
      steps.unshift(`#${esc(n.id)}`);
      break;
    }
    const tag = n.localName;
    if (tag === 'html' || tag === 'body') {
      steps.unshift(tag);
      break;
    }
    let step = tag + [...n.classList].slice(0, 3).map((c) => `.${esc(c)}`).join('');
    const parent: Element | null = n.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.localName === tag);
      if (same.length > 1) step += `:nth-of-type(${same.indexOf(n) + 1})`;
    }
    steps.unshift(step);
  }
  return steps.join(' > ');
}

const words = (el: Element): string =>
  (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);

/** Out of sight: no box, hidden, or under a fully transparent ancestor. */
function unseen(el: Element, hud: Element, env: HitEnv): boolean {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return true;
  if (env.style(el).visibility === 'hidden') return true;
  for (let n: Element | null = el; n && n !== hud.parentElement; n = n.parentElement) {
    if (env.style(n).opacity === '0') return true;
  }
  return false;
}

/** The point lies outside one of the boxes that clip `el` (a scroll box, a panel with hidden overflow). */
function clipped(el: Element, hud: Element, x: number, y: number, env: HitEnv): boolean {
  for (let n = el.parentElement; n && n !== hud; n = n.parentElement) {
    const s = env.style(n);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const r = n.getBoundingClientRect();
    if (x < r.left || x >= r.left + r.width || y < r.top || y >= r.top + r.height) return true;
  }
  return false;
}

/**
 * `got` belongs to a sticky element (a sheet's head) of the scroll box `el` scrolls in: a row scrolled under it is out of
 * reach by design, as one scrolled out of the box is.
 */
function underSticky(el: Element, got: Element, hud: Element, env: HitEnv): boolean {
  let scroller: Element | null = null;
  for (let n = el.parentElement; n && n !== hud; n = n.parentElement) {
    const s = env.style(n);
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      scroller = n;
      break;
    }
  }
  if (!scroller || !scroller.contains(got)) return false;
  for (let n: Element | null = got; n && n !== scroller; n = n.parentElement) if (env.style(n).position === 'sticky') return true;
  return false;
}

/**
 * Every visible control in `hud` whose centre a press does not reach. Skipped: controls out of sight, controls
 * scrolled or clipped out of their own box or under a sticky head of it, and the scene's labels (.labels), which follow points of the scene and may
 * stand under a panel by design.
 */
export function hits(hud: Element, env: HitEnv = browser()): Hit[] {
  const out: Hit[] = [];
  for (const el of hud.querySelectorAll(CONTROLS)) {
    if (el.closest('.labels') || unseen(el, hud, env)) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (clipped(el, hud, x, y, env)) continue;
    const got = env.at(x, y);
    if (got && (got === el || el.contains(got))) continue;
    if (got && underSticky(el, got, hud, env)) continue;
    out.push({ el: selectorOf(el), at: [Math.round(x), Math.round(y)], got: got ? selectorOf(got) : null, text: words(el) });
  }
  return out;
}

/** Rounded rectangles of the first element each selector finds; null for one that finds nothing. */
export function rects(selectors: string | string[], root: ParentNode = document): Record<string, Box | null> {
  const out: Record<string, Box | null> = {};
  for (const sel of typeof selectors === 'string' ? [selectors] : selectors) {
    const el = root.querySelector(sel);
    if (!el) {
      out[sel] = null;
      continue;
    }
    const r = el.getBoundingClientRect();
    const left = Math.round(r.left);
    const top = Math.round(r.top);
    const right = Math.round(r.left + r.width);
    const bottom = Math.round(r.top + r.height);
    out[sel] = { left, top, width: right - left, height: bottom - top, right, bottom };
  }
  return out;
}

/** Puts `window.__shell` on the page. */
export function installShellDebug(hud: HTMLElement): ShellDebug {
  const api: ShellDebug = { hits: () => hits(hud), rects: (s) => rects(s) };
  Object.assign(window, { __shell: api });
  return api;
}
