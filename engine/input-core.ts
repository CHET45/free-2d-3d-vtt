// Who gets a pointer or a key on the canvas: one exclusive tool mode, else the layers in their order.
// Pure: no DOM, no three.js. The DOM binding feeds it; so does a test.

export const TAP_PX = 6;
/** The same for a finger or a pen: a finger rolls as it presses, and a tap on a figurine must not become its move. */
export const TAP_TOUCH_PX = 12;
export const tapPx = (p: { mouse: boolean }): number => (p.mouse ? TAP_PX : TAP_TOUCH_PX);
export const TAP_MS = 450;
/** A finger resting this long in one place is the right click it does not have. */
export const HOLD_MS = 500;
/**
 * A key binding at this order or above is asked before the current tool mode: it belongs to what stands over
 * everything on the screen (the popover), which Escape closes first. Every other binding is asked after the mode.
 */
export const OVER_MODE = 50;

/** One pointer event, reduced to what arbitration needs. */
export interface Pointer {
  /** PointerEvent.pointerId. */
  id: number;
  /** Client coordinates. */
  x: number;
  y: number;
  /** PointerEvent.button (meaningful on down and up). */
  button: number;
  /** PointerEvent.buttons. */
  buttons: number;
  mouse: boolean;
  alt: boolean;
  shift: boolean;
  ctrl: boolean;
  /** Shift or Alt of this sample is a button's (`Input.keep`), not a key's: an Alt nobody presses is no Alt+click. */
  kept?: true;
  /** Milliseconds on a monotonic clock. */
  t: number;
}

/** What to show for the pointer position. */
export interface Hover { tip?: string; cursor?: string }

export type DragEnd = 'drop' | 'tap' | 'cancel';

/** A drag taken over at pointerdown: the camera does not move and no click follows. */
export interface Gesture {
  /** Cursor while the drag lasts. Default 'grabbing'. */
  cursor?: string;
  /** The tap radius of this drag, pixels, when it is not the pointer's own (`tapPx`): a line drawn by hand begins sooner. */
  slack?: number;
  /** At most once per frame, and only after the pointer left the tap radius. */
  move(p: Pointer): void;
  /**
   * 'drop': moved and released. 'tap': released inside the tap radius, however long it took.
   * 'cancel': pointercancel, window blur, a tool mode started, or a second finger came down before the first one moved
   * (a pinch). `p` is the last known pointer.
   */
  end(p: Pointer, how: DragEnd): void;
}

export interface InputHandler {
  /** Primary pointerdown on the canvas. Return a gesture to take the drag. */
  down?(p: Pointer): Gesture | null;
  /** A plain click or tap. Return true when used. */
  click?(p: Pointer): boolean;
  /**
   * A finger or a pen held still for HOLD_MS: what a right click does here. Return true when used; no click and no drag
   * follow. Not asked while a tool mode is on.
   */
  hold?(p: Pointer): boolean;
  /** Mouse hover, at most once per frame. Null lets the next handler answer. */
  hover?(p: Pointer): Hover | null;
}

export interface KeyPress {
  code: string;
  key: string;
  shift: boolean;
  repeat: boolean;
  /** A control of the page already used this press (it called preventDefault: the turn bar's Home on a portrait). */
  handled?: boolean;
}

/** 'leave': its owner ended it. 'cancel': an unused Escape. 'replaced': another mode started. */
export type ExitReason = 'leave' | 'cancel' | 'replaced';

/** An exclusive tool: while it is on, layers get no downs, clicks or hovers. */
/** `text`: the next press; `keys`: what the keys do meanwhile, for a page with a keyboard. */
export interface Step { text: string; keys?: string }

export interface InputMode extends InputHandler {
  readonly id: string;
  /** Extra class on <body> while the mode is on (cursor rules live in CSS). */
  readonly bodyClass?: string;
  /** Cursor over the canvas when `hover` gives none. Default 'crosshair'. */
  readonly cursor?: string;
  /** What the next press does, in words: they stand over the bottom panel while the mode is on (engine/gm/touch.ts). */
  step?(): Step;
  /** A key pressed outside form fields. Return true when used. An unused Escape ends the mode. */
  key?(k: KeyPress): boolean;
  /** The mode is no longer current. It must leave nothing behind: previews, labels, state. */
  exit?(why: ExitReason): void;
}

export interface Input {
  /** Start a tool mode. The current one, if any, exits with 'replaced'; a drag in progress ends as 'cancel'. */
  enter(mode: InputMode): void;
  /** End the mode with this id if it is the current one. */
  leave(id: string): void;
  /** Id of the current mode, null when idle. */
  mode(): string | null;
  /** What the current mode says of its next press; null: nothing. */
  step(): Step | null;
  onMode(fn: (id: string | null) => void): () => void;
  /** Whether a drag is on. */
  dragging(): boolean;
  /** Idle handler, asked in descending `order` while no mode is on. */
  layer(handler: InputHandler, order: number): () => void;
  /** Asked before the mode and the layers for every click: modifier shortcuts such as Alt+click. */
  shortcut(fn: (p: Pointer) => boolean): () => void;
  /**
   * The press of this pointer that is on now began on a control over the canvas (a chip): a drag, the camera and a held
   * finger go on as from the canvas, but its tap, however long it took, is `fn`'s and nobody else's. False when no such
   * press is on (a second finger, another button).
   */
  tap(pointerId: number, fn: () => void): boolean;
  /**
   * A key by KeyboardEvent.code, asked in descending `order` (default 0) until one returns true: after the mode, unless
   * `order` is OVER_MODE or more, which is asked before it. A key pressed with Alt arrives as `Alt+<code>`
   * (`Alt+Digit1`): only a binding that names it so gets it, and a mode never takes it for the plain key. `key:<sign>`
   * (`key:+`) is a key by what it types, wherever the layout keeps it: asked last, after everything bound to its place. A key of the digit row stays a digit.
   */
  bindKey(code: string, fn: (k: KeyPress) => boolean | void, order?: number): () => void;
  /**
   * Shift or Alt held down by a button of the page, for a hand without a keyboard: every handler hears it with the
   * pointer as if the key were down. The shortcuts do not: they are of the real key.
   */
  keep(key: KeptKey, on: boolean): void;
  kept(key: KeptKey): boolean;
  /** A button of the page stands for a key: whoever has the key answers. True when something used it. */
  press(code: string): boolean;
}

export type KeptKey = 'shift' | 'alt';

export interface FrameResult {
  /** A drag move was delivered: draw this frame. */
  moved: boolean;
  /** Set when the mouse moved since the last frame: show or hide the tooltip. */
  hover: { x: number; y: number; hover: Hover | null } | null;
  /** Cursor for the canvas right now. */
  cursor: string;
}

/** Driver side: fed by the DOM binding, or by a test. */
export interface InputCore extends Input {
  /**
   * 'take': a handler took the drag (stop the event, capture the pointer). 'block': stop the event. 'pass': let it
   * through. 'pinch': the second finger over a drag that has not moved, which is cancelled: the camera gets both, the
   * press it never heard of first.
   */
  down(p: Pointer): 'take' | 'block' | 'pass' | 'pinch';
  move(p: Pointer): void;
  up(p: Pointer): void;
  cancel(pointerId: number): void;
  /** The pointer has rested for HOLD_MS (the driver's timer); true when a handler used it. */
  hold(pointerId: number): boolean;
  /** Window blur: end a gesture as 'cancel', forget presses. */
  reset(): void;
  /** Returns true when something used the key. */
  key(k: KeyPress): boolean;
  /** Once per frame: deliver the pending drag move, resolve the pending hover. */
  frame(): FrameResult;
}

/** Handlers from the highest order down; those of one order in the order they came. */
interface Chain<T> {
  add(value: T, order: number): () => void;
  /** Asks from the top until one gives a truthy answer; only handlers with `min <= order < below`. */
  ask<R>(question: (value: T) => R | null | undefined | false, min?: number, below?: number): R | null;
}

function createChain<T>(): Chain<T> {
  let slots: Array<{ value: T; order: number; live: boolean }> = [];
  return {
    add(value, order) {
      const slot = { value, order, live: true };
      const at = slots.findIndex((s) => s.order < order);
      // A new array on every change: a chain that is being asked keeps walking the one it started with
      slots = at < 0 ? [...slots, slot] : [...slots.slice(0, at), slot, ...slots.slice(at)];
      return () => {
        slot.live = false;
        slots = slots.filter((s) => s !== slot);
      };
    },
    ask(question, min = -Infinity, below = Infinity) {
      for (const slot of slots) {
        // Taken back by a handler asked earlier in this very walk: its owner may be gone already
        if (!slot.live || slot.order < min || slot.order >= below) continue;
        const answer = question(slot.value);
        if (answer) return answer;
      }
      return null;
    },
  };
}

/** A pointer that went down and that nobody took: a click, if it comes up soon and close by. */
interface Press { id: number; x: number; y: number; t: number; click: boolean; last: Pointer }

/** A pointer whose drag a handler took, with where it started. */
interface Drag { id: number; gesture: Gesture; x: number; y: number; moved: boolean; last: Pointer; pending: Pointer | null }

export function createInputCore(o: { bodyClass?(name: string, on: boolean): void } = {}): InputCore {
  const layers = createChain<InputHandler>();
  const shortcuts = createChain<(p: Pointer) => boolean>();
  const bindings = new Map<string, Chain<(k: KeyPress) => boolean | void>>();
  const listeners = createChain<(id: string | null) => void>();

  let mode: InputMode | null = null;
  /** The mode the body classes and the listeners were last told about. */
  let announced: InputMode | null = null;
  /** Id of the mode whose `exit` is running. */
  let closing: string | null = null;
  let drag: Drag | null = null;
  let press: Press | null = null;
  /** Whose the tap of that press is (`Input.tap`). */
  let owed: { id: number; fn: () => void } | null = null;
  /** Pointers resting on the canvas, the dragging one aside. */
  const held = new Set<number>();
  let hoverAt: Pointer | null = null;
  /** The answer to the last hover: the cursor keeps it until the mouse moves again. */
  let hover: Hover | null = null;
  const kept: Record<KeptKey, boolean> = { shift: false, alt: false };
  const dressed = (p: Pointer): Pointer =>
    ((kept.shift && !p.shift) || (kept.alt && !p.alt) ? { ...p, shift: p.shift || kept.shift, alt: p.alt || kept.alt, kept: true } : p);

  const endDrag = (how: DragEnd, at?: Pointer): void => {
    const d = drag;
    if (!d) return;
    // Forgotten before its owner hears of it: an `end` that changes the mode must not get a second `end`
    drag = null;
    d.gesture.end(at ?? d.last, how);
  };

  const flush = (): boolean => {
    const p = drag?.pending;
    if (!drag || !p) return false;
    drag.pending = null;
    drag.gesture.move(p);
    return true;
  };

  const announce = (): void => {
    if (announced === mode) return;
    const before = announced?.bodyClass;
    const after = mode?.bodyClass;
    if (before !== after) {
      if (before) o.bodyClass?.(before, false);
      if (after) o.bodyClass?.(after, true);
    }
    if (!announced !== !mode) o.bodyClass?.('tool-on', mode !== null);
    announced = mode;
    // It answered for whoever owned the pointer before
    hover = null;
    const told = mode;
    listeners.ask((fn) => {
      fn(told?.id ?? null);
      // a listener that changed the mode had everyone told of the new one: the rest of this walk would be stale
      return announced !== told;
    });
  };

  const close = (m: InputMode, why: ExitReason): void => {
    const outer = closing;
    closing = m.id;
    try {
      m.exit?.(why);
    } finally {
      closing = outer;
    }
  };

  const change = (next: InputMode | null, why: ExitReason): void => {
    const prev = mode;
    // Current before anyone hears of it: an `exit` that calls `leave` must find its mode already gone
    mode = next;
    try {
      if (prev) close(prev, why);
      if (drag) {
        // The drag is over, but its pointer still rests on the canvas
        held.add(drag.id);
        endDrag('cancel');
      }
    } finally {
      // Whatever a handler threw, the body classes follow the mode: a stuck `tool-on` would keep the place labels dead
      announce();
    }
  };

  const click = (p: Pointer): void => {
    if (shortcuts.ask((fn) => fn(p))) return;
    const q = dressed(p);
    if (mode) mode.click?.(q);
    else layers.ask((h) => h.click?.(q));
  };

  const key = (k: KeyPress): boolean => {
    const used = (fn: (k: KeyPress) => boolean | void): boolean => fn(k) === true;
    if (bindings.get(k.code)?.ask(used, OVER_MODE)) return true;
    const m = mode;
    if (m) {
      if (m.key?.(k)) return true;
      if (k.code === 'Escape' && mode === m) {
        change(null, 'cancel');
        return true;
      }
    }
    if (bindings.get(k.code)?.ask(used, -Infinity, OVER_MODE)) return true;
    return !/^(Alt\+|Digit)/.test(k.code) && (bindings.get(`key:${k.key}`)?.ask(used) ?? false);
  };

  return {
    enter(next) {
      // Already on: a second `exit` would have it clean up while it stays current
      if (next !== mode) change(next, 'replaced');
    },
    leave(id) {
      // Called from the `exit` of a mode that a namesake replaced, it means the old one, which is gone already
      if (mode && mode.id === id && closing !== id) change(null, 'leave');
    },
    dragging: () => drag !== null,
    mode: () => mode?.id ?? null,
    step: () => mode?.step?.() ?? null,
    onMode: (fn) => listeners.add(fn, 0),
    layer: (handler, order) => layers.add(handler, order),
    shortcut: (fn) => shortcuts.add(fn, 0),
    tap(pointerId, fn) {
      if (drag?.id !== pointerId && press?.id !== pointerId) return false;
      owed = { id: pointerId, fn };
      return true;
    },
    bindKey(code, fn, order = 0) {
      let chain = bindings.get(code);
      if (!chain) bindings.set(code, (chain = createChain()));
      return chain.add(fn, order);
    },
    keep: (which, on) => void (kept[which] = on),
    kept: (which) => kept[which],
    press: (code) => key({ code, key: code, shift: kept.shift, repeat: false }),

    down(p) {
      if (drag) {
        if (p.id === drag.id) return 'block';
        held.add(p.id);
        // Two fingers put down on a figurine mean the view; a drag on its way is not broken off by one
        if (drag.moved || drag.last.mouse || p.mouse) return 'block';
        held.add(drag.id);
        hoverAt = null;
        endDrag('cancel');
        return 'pinch';
      }
      if (owed?.id === p.id) owed = null;
      // A pointer that is down cannot go down again: its release never arrived (it happened off the canvas)
      if (press?.id === p.id) press = null;
      held.delete(p.id);
      const alone = held.size === 0;
      held.add(p.id);
      // The tooltip hides on a press; a hover resolved after it would bring it back
      hoverAt = null;
      if (!alone && press) press.click = false;
      if (!alone || p.button !== 0) return 'pass';
      const q = dressed(p);
      const gesture = (mode ? mode.down?.(q) : layers.ask((h) => h.down?.(q))) ?? null;
      if (!gesture) {
        press = { id: p.id, x: p.x, y: p.y, t: p.t, click: true, last: p };
        return 'pass';
      }
      held.delete(p.id);
      // No other pointer is down, so a press still on record is one whose release never arrived
      press = null;
      drag = { id: p.id, gesture, x: p.x, y: p.y, moved: false, last: p, pending: null };
      return 'take';
    },
    move(p) {
      if (drag && p.id === drag.id) {
        drag.last = p;
        if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < (drag.gesture.slack ?? tapPx(p))) return;
        drag.moved = true;
        drag.pending = dressed(p);
      } else if (press?.id === p.id && p.buttons !== 0) {
        press.last = p;
      } else if (p.buttons === 0) {
        // Moving with nothing pressed, it is not down: its release was never reported (it happened off the window)
        held.delete(p.id);
        if (p.mouse) hoverAt = p;
      }
    },
    up(p) {
      const tap = owed?.id === p.id ? owed.fn : null;
      if (tap) owed = null;
      const d = drag;
      if (d && p.id === d.id) {
        flush();
        // The move just delivered may have ended the drag itself, by starting a mode
        if (drag === d) {
          endDrag(d.moved ? 'drop' : tap ? 'cancel' : 'tap', dressed(p));
          if (!d.moved) tap?.();
        }
        // A drag ended that way left its pointer on record as resting on the canvas, and here it lifts
        held.delete(p.id);
        return;
      }
      held.delete(p.id);
      const was = press;
      if (!was || was.id !== p.id) return;
      press = null;
      const travel = Math.hypot(p.x - was.x, p.y - was.y);
      if (!was.click || p.button !== 0 || travel > tapPx(p)) return;
      if (tap) tap();
      else if (p.t - was.t < TAP_MS) click(p);
    },
    cancel(pointerId) {
      held.delete(pointerId);
      if (press?.id === pointerId) press = null;
      if (drag?.id === pointerId) endDrag('cancel');
    },
    hold(pointerId) {
      if (mode) return false;
      const d = drag?.id === pointerId && !drag.moved ? drag : null;
      const was = press?.id === pointerId && press.click ? press : null;
      const at = d?.last ?? was?.last;
      const from = d ?? was;
      if (!at || !from || at.mouse || held.size > (d ? 0 : 1) || Math.hypot(at.x - from.x, at.y - from.y) > TAP_TOUCH_PX) return false;
      if (!layers.ask((h) => h.hold?.(at))) return false;
      press = null;
      // the finger still rests on the canvas; a drag that began under it is given back unmoved
      if (drag !== null && drag === d) {
        held.add(pointerId);
        endDrag('cancel');
      }
      return true;
    },
    reset() {
      held.clear();
      press = null;
      endDrag('cancel');
    },
    key,
    frame() {
      const moved = flush();
      let seen: FrameResult['hover'] = null;
      const at = hoverAt;
      if (at) {
        hoverAt = null;
        hover = (mode ? mode.hover?.(dressed(at)) : layers.ask((h) => h.hover?.(dressed(at)))) ?? null;
        seen = { x: at.x, y: at.y, hover };
      }
      const cursor = drag ? drag.gesture.cursor ?? 'grabbing' : hover?.cursor ?? (mode ? mode.cursor ?? 'crosshair' : 'grab');
      return { moved, hover: seen, cursor };
    },
  };
}
