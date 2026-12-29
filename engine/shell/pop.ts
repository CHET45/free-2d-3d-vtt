// engine/shell/pop.ts
// One popover at a time over the whole HUD: a glass dialog placed by its anchor as the approved mockup places its
// popovers (`place()`). A press outside closes it; Escape closes it before anything else that
// Escape does, a tool mode included (app/clicks.ts binds `escape()` through the input at POP_ESCAPE_ORDER; a field inside
// answers its own). An opened popover takes the focus on its first control, unless that is a text field (the caller focuses it if it wants);
// closed while the focus was inside it, it gives the focus back to its anchor.

import { nothing, render, type TemplateResult } from 'lit-html';
import { OVER_MODE } from '../input-core.ts';
import { tabbables, typed } from './focus.ts';
import { isPhone, isSideways } from './phone.ts';
import { panelBox } from './ui-scale.ts';

/** The order of the popover's Escape binding (app/clicks.ts): asked before the tool mode and every other binding. */
export const POP_ESCAPE_ORDER = OVER_MODE;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface PopOptions {
  /** The dialog's accessible name. */
  label?: string;
  /** Width of the box in CSS px; without it the box takes its content's width (at least 210 px). */
  width?: number;
  /** Padding of the box in CSS px; without it the shell's 6 px. */
  padding?: number;
}

export interface Pop {
  /** Opens the popover at `anchor`; one that is open, at any anchor, closes first. */
  open(anchor: Element, render: () => TemplateResult, o?: PopOptions): void;
  close(): void;
  /** Whether a popover is open; with `anchor`, whether it is open at that anchor (an opener toggles with it). */
  isOpen(anchor?: Element): boolean;
  /** Renders again and places again; closes when the anchor has left the page. */
  refresh(): void;
  /** Places again where the anchor now is, without drawing again (what was typed in a field stays); closes when the
   *  anchor has left the page. The shell calls it on every relayout. */
  place(): void;
  /** Escape: closes an open popover and reports true, false when none is open. */
  escape(): boolean;
}

/** Room kept between the box and the edges of the stage, and between the box and its anchor. */
const EDGE = 8;
const ABOVE_GAP = 10;
const BELOW_GAP = 8;

/**
 * Where the box stands inside the stage, in px from the stage's left edge and from its top or bottom edge: centred on
 * the anchor and kept 8 px inside the stage; above the anchor when there is more room than under it, under it otherwise.
 * `maxHeight` is the room on that side, so a tall box scrolls instead of running past the stage's far edge.
 * `beside`: a box that fits on neither side stands to the right or to the left of the anchor with the whole height, where
 * there is the width for it.
 */
export function placePop(anchor: Rect, pop: Size, stage: Rect, beside = false): { left: number; top?: number; bottom?: number; maxHeight: number } {
  const left = Math.max(EDGE, Math.min(stage.width - pop.width - EDGE, anchor.left - stage.left + anchor.width / 2 - pop.width / 2));
  // an anchor in a list (a line of the journal) may be scrolled past the stage's edge: the box stays inside
  // the room and not the anchor's own top: the panel of a phone at the largest size begins over the middle of the screen
  const above = anchor.top - stage.top;
  const under = stage.height - above - anchor.height;
  if (beside && pop.height > Math.max(above - ABOVE_GAP, under - BELOW_GAP) - EDGE) {
    const from = anchor.left - stage.left;
    const right = from + anchor.width + BELOW_GAP;
    const at = right + pop.width + EDGE <= stage.width ? right : from - BELOW_GAP - pop.width;
    if (at >= EDGE) {
      const maxHeight = Math.max(0, stage.height - 2 * EDGE);
      return { left: at, top: Math.max(EDGE, Math.min(above, stage.height - EDGE - pop.height)), maxHeight };
    }
  }
  if (above > under) {
    const bottom = Math.max(EDGE, stage.top + stage.height - anchor.top + ABOVE_GAP);
    return { left, bottom, maxHeight: Math.max(0, stage.height - bottom - EDGE) };
  }
  const top = Math.max(EDGE, anchor.top + anchor.height - stage.top + BELOW_GAP);
  return { left, top, maxHeight: Math.max(0, stage.height - top - EDGE) };
}

export function createPop(host: HTMLElement): Pop {
  const layer = document.createElement('div');
  layer.className = 'sh-pops';
  const box = document.createElement('div');
  box.className = 'sh-glass sh-pop';
  box.setAttribute('role', 'dialog');
  // a box with nothing to press still takes the focus, so Escape and Tab start from it
  box.setAttribute('tabindex', '-1');
  box.hidden = true;
  layer.appendChild(box);
  host.appendChild(layer);

  let anchor: Element | null = null;
  let draw: (() => TemplateResult) | null = null;

  function place(): void {
    if (!anchor) return;
    if (!anchor.isConnected) {
      close();
      return;
    }
    // scrollHeight below: the box still has the maxHeight of the place before.
    // Measured at the corner: a box left near the right edge would shrink to the room it has there
    box.style.left = '0px';
    box.style.top = '0px';
    box.style.bottom = 'auto';
    // the bottom panel of a phone has rows: over the whole of it, not over the row above the button
    const row = panelBox(anchor);
    const panel = isPhone() ? anchor.closest('.sh-hud') : null;
    const { top, height } = panel === null ? row : panelBox(panel);
    const at = placePop({ left: row.left, width: row.width, top, height }, { width: box.offsetWidth, height: box.scrollHeight }, panelBox(host),
      // a phone on its side: half its height shows three rows of the menu of a figure
      panel === null && isSideways());
    box.style.left = `${Math.round(at.left)}px`;
    box.style.top = at.top === undefined ? 'auto' : `${Math.round(at.top)}px`;
    box.style.bottom = at.bottom === undefined ? 'auto' : `${Math.round(at.bottom)}px`;
    box.style.maxHeight = `${Math.floor(at.maxHeight)}px`;
  }

  /** `keepFocus`: the press that closes it puts the focus where it lands. */
  function close(keepFocus = false): void {
    if (!anchor) return;
    const back = anchor;
    const had = box.contains(document.activeElement);
    back.setAttribute('aria-expanded', 'false');
    anchor = null;
    draw = null;
    render(nothing, box);
    box.hidden = true;
    if (had && !keepFocus && back instanceof HTMLElement && back.isConnected) back.focus();
  }

  function refresh(): void {
    if (!anchor || !draw) return;
    if (!anchor.isConnected) {
      close();
      return;
    }
    render(draw(), box);
    place();
  }

  // Capture phase: a tool that takes the press on the canvas (the ruler, a figurine drag) stops it there. A press on
  // the anchor is left to the anchor's own click, which toggles with isOpen(anchor).
  document.addEventListener('pointerdown', (e) => {
    if (!anchor || !(e.target instanceof Node)) return;
    if (box.contains(e.target) || anchor.contains(e.target)) return;
    close(true);
  }, { capture: true });
  // The input arbiter skips keys typed in a field: a field inside the popover answers its own Escape
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !anchor) return;
    e.stopPropagation();
    close();
  });

  return {
    open(at, fn, o = {}) {
      close();
      anchor = at;
      draw = fn;
      if (o.label) box.setAttribute('aria-label', o.label);
      else box.removeAttribute('aria-label');
      box.style.width = o.width === undefined ? '' : `${o.width}px`;
      box.style.padding = o.padding === undefined ? '' : `${o.padding}px`;
      box.hidden = false;
      at.setAttribute('aria-expanded', 'true');
      refresh();
      // a text field first is the caller's to focus: on a touch screen it would raise the on-screen keyboard over the box,
      // and a number the caller filled in would take the next key typed (cast-damage.ts)
      const first = tabbables(box)[0];
      if (first && !typed(first)) first.focus();
      else box.focus();
    },
    close: () => close(),
    isOpen: (at) => anchor !== null && (at === undefined || anchor === at),
    refresh,
    place,
    escape() {
      if (!anchor) return false;
      close();
      return true;
    },
  };
}
