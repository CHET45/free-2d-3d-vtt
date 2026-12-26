// The arbiter on a real page: turns the pointer events of the canvas and the keys of the window into
// the plain samples of the core, and does to each event what the core's answer asks for.

import { HOLD_MS, createInputCore, type Input, type KeyPress, type Pointer } from './input-core.ts';

export type { Gesture, Hover, Input, InputHandler, InputMode, KeptKey, KeyPress, Pointer } from './input-core.ts';

export interface InputHost {
  canvas: HTMLCanvasElement;
  showTooltip(text: string, x: number, y: number): void;
  hideTooltip(): void;
  /** True while an overlay owns the keyboard: the help card or anything with [data-modal]. */
  blocked(): boolean;
}

const FIELDS = 'input, textarea, select, [contenteditable]';

const sample = (e: PointerEvent): Pointer => ({
  id: e.pointerId,
  x: e.clientX,
  y: e.clientY,
  button: e.button,
  buttons: e.buttons,
  mouse: e.pointerType === 'mouse',
  alt: e.altKey,
  shift: e.shiftKey,
  ctrl: e.ctrlKey,
  t: performance.now(),
});

/** `frame()` is called by the render loop; true means "draw this frame". */
export function createInput(host: InputHost): Input & { frame(): boolean } {
  const { canvas } = host;
  const core = createInputCore({ bodyClass: (name, on) => document.body.classList.toggle(name, on) });
  /** The pointer the canvas captured for a taken drag. */
  let captured: number | null = null;
  /** The last event of that pointer: where the camera takes it over when a second finger makes a pinch of it. */
  let taken: PointerEvent | null = null;
  /** That press is being told to the camera, not to the core. */
  let telling = false;
  /** Whether the mouse is over the canvas. */
  let over = false;
  let cursor = '';
  /** A finger is down: at the end of this it is held. A second finger or its release starts it anew or ends it. */
  let holding: ReturnType<typeof setTimeout> | undefined;

  // Capture phase: on the canvas it runs before the listener of the camera controls, so a stopped press never orbits
  canvas.addEventListener('pointerdown', (e) => {
    if (telling) return;
    // A taken drag is default-prevented, which would leave the focus in a field that saves on blur
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches(FIELDS)) focused.blur();
    host.hideTooltip();
    const verdict = core.down(sample(e));
    clearTimeout(holding);
    if (e.pointerType !== 'mouse') holding = setTimeout(() => core.hold(e.pointerId), HOLD_MS);
    if (verdict === 'pinch' && taken !== null) {
      const { pointerId, pointerType, isPrimary, clientX, clientY, screenX, screenY } = taken;
      captured = taken = null;
      telling = true;
      try {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId, pointerType, isPrimary, clientX, clientY, screenX, screenY, button: 0, buttons: 1, cancelable: true }));
      } finally {
        telling = false;
      }
      return;
    }
    if (verdict === 'pass') return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (verdict !== 'take') return;
    captured = e.pointerId;
    taken = e;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer made by a script cannot be captured; the drag then lasts while it stays over the canvas */
    }
  }, { capture: true });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') over = true;
    if (e.pointerId === captured) taken = e;
    core.move(sample(e));
  });
  canvas.addEventListener('pointerleave', () => {
    over = false;
    host.hideTooltip();
  });

  // On the window, not on the canvas: with the camera locked nothing captures a press the core let through,
  // and its release over a panel would never be heard of
  window.addEventListener('pointerup', (e) => {
    clearTimeout(holding);
    if (e.pointerId === captured) captured = null;
    core.up(sample(e));
  }, { capture: true });
  window.addEventListener('pointercancel', (e) => {
    if (e.pointerId === captured) captured = null;
    core.cancel(e.pointerId);
  }, { capture: true });
  // After a release the capture is given back too, but by then `captured` is cleared: this is the capture
  // taken away in the middle of a drag (a system dialog, a context menu), after which no release arrives
  canvas.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId !== captured) return;
    captured = null;
    core.cancel(e.pointerId);
  });
  window.addEventListener('blur', () => core.reset());

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) {
      // «Select all» with no field under it would paint every panel and name of the table blue, and no click on the map takes that off
      if (e.code === 'KeyA' && !e.altKey && !(e.target as Element | null)?.closest?.(FIELDS) && !host.blocked()) e.preventDefault();
      return;
    }
    // One press, one effect: held down, Escape would go on to close the next thing in line
    if (e.repeat && e.code === 'Escape') return;
    if ((e.target as Element | null)?.closest?.(FIELDS) || host.blocked()) return;
    // A key with Alt is the browser's unless a binding names it «Alt+<code>» (Alt+Digit1: the detail card of a cell)
    const code = e.altKey ? `Alt+${e.code}` : e.code;
    const press: KeyPress = { code, key: e.key, shift: e.shiftKey, repeat: e.repeat };
    // a control that used the key itself (preventDefault on the way up) says so to the bindings
    if (e.defaultPrevented) press.handled = true;
    if (core.key(press)) e.preventDefault();
  });

  // The tooltip spoke for whoever owned the pointer before
  core.onMode(() => host.hideTooltip());

  return {
    enter: core.enter,
    leave: core.leave,
    mode: core.mode,
    onMode: core.onMode,
    dragging: core.dragging,
    layer: core.layer,
    shortcut: core.shortcut,
    bindKey: core.bindKey,
    keep: core.keep,
    kept: core.kept,
    press: core.press,
    frame() {
      const result = core.frame();
      if (result.hover) {
        // A hover answered after the mouse has left must not bring the tooltip back
        const tip = over ? result.hover.hover?.tip : undefined;
        if (tip) host.showTooltip(tip, result.hover.x, result.hover.y);
        else host.hideTooltip();
      }
      if (result.cursor !== cursor) canvas.style.cursor = cursor = result.cursor;
      return result.moved;
    },
  };
}
