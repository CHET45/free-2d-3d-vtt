// The DOM binding of the arbiter on stand-ins for the canvas, the window and the document. What is
// checked here is what the binding adds to the core: which events it stops, captures and prevents.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInput } from './input.ts';

/** Hands plain objects to its listeners in the order they were added; a stopped event goes no further. */
function target(extra = {}) {
  const listeners = [];
  return {
    ...extra,
    addEventListener: (type, fn) => listeners.push([type, fn]),
    fire(type, event = {}) {
      for (const [t, fn] of listeners) if (t === type && !event.stopped) fn(event);
      return event;
    },
  };
}

const pointer = (over = {}) => ({
  pointerId: 1, clientX: 0, clientY: 0, button: 0, buttons: 1, pointerType: 'mouse', altKey: false, shiftKey: false, ctrlKey: false,
  stopped: false,
  prevented: false,
  stopImmediatePropagation() {
    this.stopped = true;
  },
  preventDefault() {
    this.prevented = true;
  },
  ...over,
});

const keydown = (code, over = {}) => ({
  code, key: code, shiftKey: false, repeat: false, ctrlKey: false, metaKey: false, altKey: false, target: { closest: () => null },
  prevented: false,
  preventDefault() {
    this.prevented = true;
  },
  ...over,
});

/** Something that can hold the focus; `field` makes it a form field. */
class HTMLElement {
  constructor(field, log) {
    this.field = field;
    this.log = log;
  }

  matches() {
    return this.field;
  }

  blur() {
    this.log.push('blur');
  }
}

/** A page with a canvas and nothing else: the binding under test and the stand-ins it listens to. */
function stage() {
  const canvas = target({
    style: { cursor: '' },
    captured: [],
    setPointerCapture(id) {
      this.captured.push(id);
    },
  });
  const win = target();
  const body = new Set();
  const page = { blocked: false };
  /** Tooltip calls as they came: [text, x, y] for a show, null for a hide. */
  const tips = [];
  globalThis.HTMLElement = HTMLElement;
  globalThis.window = win;
  globalThis.document = { activeElement: null, body: { classList: { toggle: (name, on) => (on ? body.add(name) : body.delete(name)) } } };
  const input = createInput({
    canvas,
    showTooltip: (text, x, y) => tips.push([text, x, y]),
    hideTooltip: () => tips.push(null),
    blocked: () => page.blocked,
  });
  return { canvas, win, body, page, tips, input };
}

/** A gesture that writes down what it is told. */
function recorder() {
  const log = [];
  return { log, gesture: { move: (p) => log.push(`move ${p.x},${p.y}`), end: (p, how) => log.push(`${how} ${p.x},${p.y}`) } };
}

// ── pointerdown ───────────────────────────────────────────────────────────────

test('a press nobody takes is left to the camera', () => {
  const { canvas, tips, input } = stage();
  input.layer({ down: () => null }, 0);

  const e = canvas.fire('pointerdown', pointer());
  assert.equal(e.stopped, false);
  assert.equal(e.prevented, false);
  assert.deepEqual(canvas.captured, []);
  assert.deepEqual(tips, [null], 'the tooltip hides on every press');
});

test('a press a handler takes is stopped, default-prevented and captured', () => {
  const { canvas, input } = stage();
  let camera = 0;
  input.layer({ down: () => recorder().gesture }, 0);
  canvas.addEventListener('pointerdown', () => camera++);

  const e = canvas.fire('pointerdown', pointer({ pointerId: 7 }));
  assert.equal(e.stopped, true);
  assert.equal(e.prevented, true);
  assert.deepEqual(canvas.captured, [7]);
  assert.equal(camera, 0, 'the camera controls never hear of it');
});

test('a second finger before the first one moved: the camera hears both presses, the first one where that finger is now', () => {
  const { canvas, win, input } = stage();
  const { log, gesture } = recorder();
  input.layer({ down: () => gesture }, 0);
  const camera = [];
  canvas.addEventListener('pointerdown', (e) => camera.push([e.pointerId, e.pointerType, e.clientX, e.button, e.buttons]));
  globalThis.PointerEvent = class {
    constructor(type, init) {
      Object.assign(this, pointer(init), { type });
    }
  };
  canvas.dispatchEvent = (e) => canvas.fire(e.type, e);

  canvas.fire('pointerdown', pointer({ pointerId: 1, pointerType: 'touch', clientX: 10 }));
  assert.deepEqual(camera, []);
  canvas.fire('pointermove', pointer({ pointerId: 1, pointerType: 'touch', clientX: 14 }));
  const e = canvas.fire('pointerdown', pointer({ pointerId: 2, pointerType: 'touch', clientX: 90 }));
  assert.equal(e.stopped, false);
  assert.deepEqual(camera, [[1, 'touch', 14, 0, 1], [2, 'touch', 90, 0, 1]]);
  assert.deepEqual(log, ['cancel 14,0']);

  // the capture that goes with the first finger is nobody's drag any more
  win.fire('pointerup', pointer({ pointerId: 1, pointerType: 'touch', buttons: 0 }));
  canvas.fire('lostpointercapture', pointer({ pointerId: 1, pointerType: 'touch' }));
  assert.deepEqual(log, ['cancel 14,0']);
});

test('a second pointer during a drag on its way is stopped and not captured', () => {
  const { canvas, input } = stage();
  input.layer({ down: () => recorder().gesture }, 0);
  canvas.fire('pointerdown', pointer({ pointerId: 1, pointerType: 'touch' }));
  canvas.fire('pointermove', pointer({ pointerId: 1, pointerType: 'touch', clientX: 30 }));

  const e = canvas.fire('pointerdown', pointer({ pointerId: 2, pointerType: 'touch' }));
  assert.equal(e.stopped, true);
  assert.equal(e.prevented, true);
  assert.deepEqual(canvas.captured, [1]);
});

test('the handler gets the event as a plain pointer sample', () => {
  const { canvas, input } = stage();
  const seen = [];
  input.layer({ down: (p) => (seen.push(p), null) }, 0);

  canvas.fire('pointerdown', pointer({ pointerId: 3, clientX: 40, clientY: 50, pointerType: 'touch', altKey: true, shiftKey: true }));
  const { t, ...rest } = seen[0];
  assert.deepEqual(rest, { id: 3, x: 40, y: 50, button: 0, buttons: 1, mouse: false, alt: true, shift: true, ctrl: false });
  assert.equal(typeof t, 'number');
});

test('a pointer that cannot be captured still drags', () => {
  const { canvas, input } = stage();
  const { log, gesture } = recorder();
  input.layer({ down: () => gesture }, 0);
  canvas.setPointerCapture = () => {
    throw new Error('InvalidPointerId');
  };

  canvas.fire('pointerdown', pointer());
  canvas.fire('pointermove', pointer({ clientX: 30 }));
  assert.equal(input.frame(), true);
  assert.deepEqual(log, ['move 30,0']);
});

test('a focused field is blurred before any handler hears of the press', () => {
  const { canvas, input } = stage();
  const log = [];
  input.layer({ down: () => (log.push('down'), null) }, 0);
  document.activeElement = new HTMLElement(true, log);

  canvas.fire('pointerdown', pointer());
  assert.deepEqual(log, ['blur', 'down']);
});

test('a focused button keeps the focus', () => {
  const { canvas } = stage();
  const log = [];
  document.activeElement = new HTMLElement(false, log);

  canvas.fire('pointerdown', pointer());
  assert.deepEqual(log, []);
});

// ── Release, cancel, lost capture, blur ───────────────────────────────────────

test('a release anywhere in the window ends the drag', () => {
  const { canvas, win, input } = stage();
  const { log, gesture } = recorder();
  input.layer({ down: () => gesture }, 0);

  canvas.fire('pointerdown', pointer());
  canvas.fire('pointermove', pointer({ clientX: 30 }));
  win.fire('pointerup', pointer({ clientX: 30, buttons: 0 }));
  assert.deepEqual(log, ['move 30,0', 'drop 30,0']);
});

test('a press released in the window is a click for the layers', () => {
  const { canvas, win, input } = stage();
  const clicks = [];
  input.layer({ click: (p) => (clicks.push([p.x, p.y]), true) }, 0);

  canvas.fire('pointerdown', pointer({ clientX: 10, clientY: 20 }));
  win.fire('pointerup', pointer({ clientX: 12, clientY: 20, buttons: 0 }));
  assert.deepEqual(clicks, [[12, 20]]);
});

test('a cancelled pointer cancels its drag', () => {
  const { canvas, win, input } = stage();
  const { log, gesture } = recorder();
  input.layer({ down: () => gesture }, 0);

  canvas.fire('pointerdown', pointer());
  win.fire('pointercancel', pointer());
  assert.deepEqual(log, ['cancel 0,0']);
});

test('a capture taken away in the middle of a drag cancels it', () => {
  const { canvas, input } = stage();
  const { log, gesture } = recorder();
  input.layer({ down: () => gesture }, 0);

  canvas.fire('pointerdown', pointer({ pointerId: 4 }));
  canvas.fire('lostpointercapture', pointer({ pointerId: 9 }));
  assert.deepEqual(log, [], 'another pointer losing a capture is none of its business');
  canvas.fire('lostpointercapture', pointer({ pointerId: 4 }));
  assert.deepEqual(log, ['cancel 0,0']);
});

test('the capture given back after a release ends nothing twice', () => {
  const { canvas, win, input } = stage();
  const { log, gesture } = recorder();
  input.layer({ down: () => gesture }, 0);

  // A browser reports the capture as lost right after every release of a captured pointer
  canvas.fire('pointerdown', pointer());
  win.fire('pointerup', pointer({ buttons: 0 }));
  canvas.fire('lostpointercapture', pointer());
  assert.deepEqual(log, ['tap 0,0']);

  canvas.fire('pointerdown', pointer());
  canvas.fire('pointermove', pointer({ clientX: 30 }));
  win.fire('pointerup', pointer({ clientX: 30, buttons: 0 }));
  canvas.fire('lostpointercapture', pointer());
  assert.deepEqual(log, ['tap 0,0', 'move 30,0', 'drop 30,0']);
});

test('a window that loses the focus cancels the drag', () => {
  const { canvas, win, input } = stage();
  const { log, gesture } = recorder();
  input.layer({ down: () => gesture }, 0);

  canvas.fire('pointerdown', pointer());
  win.fire('blur');
  assert.deepEqual(log, ['cancel 0,0']);
});

// ── Keys ──────────────────────────────────────────────────────────────────────

test('a used key is default-prevented, an unused one is left alone', () => {
  const { win, input } = stage();
  input.bindKey('KeyR', () => true);

  assert.equal(win.fire('keydown', keydown('KeyR')).prevented, true);
  assert.equal(win.fire('keydown', keydown('KeyT')).prevented, false);
});

test('a binding gets code, key, shift and repeat', () => {
  const { win, input } = stage();
  const seen = [];
  input.bindKey('KeyR', (k) => (seen.push(k), true));

  win.fire('keydown', keydown('KeyR', { key: 'к', shiftKey: true, repeat: true }));
  assert.deepEqual(seen, [{ code: 'KeyR', key: 'к', shift: true, repeat: true }]);
});

test('keys pressed with a button focused are the scene\'s; one a control already used comes marked as handled', () => {
  const { win, input } = stage();
  const seen = [];
  input.bindKey('Home', (k) => (seen.push(k), true));
  // a panel button holds the focus after a click: it is the event's target, and not a field
  const button = { closest: () => null, tagName: 'BUTTON' };
  assert.equal(win.fire('keydown', keydown('Home', { target: button })).prevented, true);
  win.fire('keydown', keydown('Home', { target: button, defaultPrevented: true }));
  assert.deepEqual(seen, [{ code: 'Home', key: 'Home', shift: false, repeat: false }, { code: 'Home', key: 'Home', shift: false, repeat: false, handled: true }]);
});

test('keys typed into a form field are not the scene\'s', () => {
  const { win, input } = stage();
  let used = 0;
  input.bindKey('KeyR', () => (used++, true));

  const e = win.fire('keydown', keydown('KeyR', { target: { closest: (selector) => (selector.includes('textarea') ? {} : null) } }));
  assert.equal(used, 0);
  assert.equal(e.prevented, false);
});

test('keys with Ctrl, Meta or Alt are the browser\'s', () => {
  const { win, input } = stage();
  let used = 0;
  input.bindKey('KeyR', () => (used++, true));

  for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) win.fire('keydown', keydown('KeyR', { [modifier]: true }));
  assert.equal(used, 0);
});

test('Ctrl+A with no field under it does not select the text of the whole table', () => {
  const { win, page } = stage();
  const all = (over) => win.fire('keydown', keydown('KeyA', { ctrlKey: true, ...over })).prevented;
  assert.equal(all(), true);
  assert.equal(all({ ctrlKey: false, metaKey: true }), true);
  assert.equal(all({ target: { closest: () => ({}) } }), false, 'a field selects its own text');
  assert.equal(win.fire('keydown', keydown('KeyC', { ctrlKey: true })).prevented, false, 'copying stays');
  page.blocked = true;
  assert.equal(all(), false, 'the text of the help may be copied');
});

test('a key with Alt reaches only a binding that names it as «Alt+code»', () => {
  const { win, input } = stage();
  const seen = [];
  input.bindKey('Digit2', () => (seen.push('plain'), true));
  input.bindKey('Alt+Digit2', (k) => (seen.push(k.code), true));

  assert.equal(win.fire('keydown', keydown('Digit2', { altKey: true })).prevented, true);
  assert.deepEqual(seen, ['Alt+Digit2']);
  // Ctrl or Meta with Alt stay the browser's; an Alt press no binding names is left alone
  win.fire('keydown', keydown('Digit2', { altKey: true, ctrlKey: true }));
  assert.equal(win.fire('keydown', keydown('Digit3', { altKey: true })).prevented, false);
  assert.deepEqual(seen, ['Alt+Digit2']);
});

test('a tool mode is not given an Alt press as its plain key, and Alt+Escape does not end it', () => {
  const { win, input } = stage();
  const keys = [];
  const exits = [];
  input.enter({ id: 'ruler', key: (k) => (keys.push(k.code), false), exit: (why) => exits.push(why) });
  win.fire('keydown', keydown('Escape', { altKey: true }));
  assert.deepEqual(keys, ['Alt+Escape']);
  assert.deepEqual(exits, []);
  assert.equal(input.mode(), 'ruler');
});

test('while an overlay owns the keyboard, no key reaches the scene', () => {
  const { win, page, input } = stage();
  const exits = [];
  input.enter({ id: 'ruler', exit: (why) => exits.push(why) });

  page.blocked = true;
  win.fire('keydown', keydown('Escape'));
  assert.deepEqual(exits, []);
  assert.equal(input.mode(), 'ruler');

  page.blocked = false;
  win.fire('keydown', keydown('Escape'));
  assert.deepEqual(exits, ['cancel']);
});

test('a held Escape closes one thing, not everything in line', () => {
  const { win, input } = stage();
  let sheet = 0;
  input.bindKey('Escape', () => (sheet++, true));
  input.enter({ id: 'ruler' });

  assert.equal(win.fire('keydown', keydown('Escape')).prevented, true);
  win.fire('keydown', keydown('Escape', { repeat: true }));
  win.fire('keydown', keydown('Escape', { repeat: true }));
  assert.equal(input.mode(), null);
  assert.equal(sheet, 0);

  win.fire('keydown', keydown('Escape'));
  assert.equal(sheet, 1);
});

test('other keys do repeat', () => {
  const { win, input } = stage();
  let turns = 0;
  input.bindKey('KeyQ', () => (turns++, true));

  win.fire('keydown', keydown('KeyQ'));
  win.fire('keydown', keydown('KeyQ', { repeat: true }));
  assert.equal(turns, 2);
});

// ── Frame: tooltip, cursor, redraw ────────────────────────────────────────────

test('a frame shows the tooltip of what is under the mouse and hides it over nothing', () => {
  const { canvas, tips, input } = stage();
  let hover = { tip: 'Кухня', cursor: 'pointer' };
  input.layer({ hover: () => hover }, 0);

  canvas.fire('pointermove', pointer({ clientX: 40, clientY: 50, buttons: 0 }));
  assert.equal(input.frame(), false, 'a hover alone is no reason to draw');
  assert.deepEqual(tips, [['Кухня', 40, 50]]);

  input.frame();
  assert.deepEqual(tips, [['Кухня', 40, 50]], 'nothing moved: nothing is shown or hidden again');

  hover = null;
  canvas.fire('pointermove', pointer({ clientX: 41, clientY: 50, buttons: 0 }));
  input.frame();
  assert.deepEqual(tips, [['Кухня', 40, 50], null]);
});

test('a hover without a tip hides the tooltip', () => {
  const { canvas, tips, input } = stage();
  input.layer({ hover: () => ({ cursor: 'grab' }) }, 0);

  canvas.fire('pointermove', pointer({ buttons: 0 }));
  input.frame();
  assert.deepEqual(tips, [null]);
});

test('a hover answered after the mouse has left the canvas shows nothing', () => {
  const { canvas, tips, input } = stage();
  input.layer({ hover: () => ({ tip: 'Кухня' }) }, 0);

  canvas.fire('pointermove', pointer({ buttons: 0 }));
  canvas.fire('pointerleave', pointer({ buttons: 0 }));
  input.frame();
  assert.deepEqual(tips, [null, null]);

  canvas.fire('pointermove', pointer({ buttons: 0 }));
  input.frame();
  assert.deepEqual(tips.at(-1), ['Кухня', 0, 0], 'back over the canvas it shows again');
});

test('a finger never brings a tooltip', () => {
  const { canvas, tips, input } = stage();
  input.layer({ hover: () => ({ tip: 'Кухня' }) }, 0);

  canvas.fire('pointermove', pointer({ pointerType: 'touch', buttons: 0 }));
  input.frame();
  assert.deepEqual(tips, []);
});

test('the cursor of the canvas is written when it changes and only then', () => {
  const { canvas, input } = stage();
  let hover = null;
  input.layer({ hover: () => hover }, 0);
  const writes = [];
  let cursor = '';
  Object.defineProperty(canvas.style, 'cursor', {
    get: () => cursor,
    set: (value) => {
      cursor = value;
      writes.push(value);
    },
  });

  input.frame();
  input.frame();
  assert.deepEqual(writes, ['grab']);

  hover = { cursor: 'pointer' };
  canvas.fire('pointermove', pointer({ buttons: 0 }));
  input.frame();
  input.frame();
  assert.deepEqual(writes, ['grab', 'pointer']);

  input.enter({ id: 'ruler' });
  input.frame();
  assert.deepEqual(writes, ['grab', 'pointer', 'crosshair']);
});

test('a frame that delivered a drag move asks for a redraw', () => {
  const { canvas, input } = stage();
  input.layer({ down: () => recorder().gesture }, 0);

  canvas.fire('pointerdown', pointer());
  assert.equal(input.frame(), false);
  canvas.fire('pointermove', pointer({ clientX: 30 }));
  assert.equal(input.frame(), true);
  assert.equal(input.frame(), false);
});

// ── Modes ─────────────────────────────────────────────────────────────────────

test('a mode puts its classes on the body and takes them off again', () => {
  const { body, input } = stage();

  input.enter({ id: 'ruler', bodyClass: 'measuring' });
  assert.deepEqual([...body].sort(), ['measuring', 'tool-on']);
  input.leave('ruler');
  assert.deepEqual([...body], []);
});

test('a tool that starts or ends takes the tooltip of the one before with it', () => {
  const { canvas, tips, input } = stage();
  input.layer({ hover: () => ({ tip: 'Кухня' }) }, 0);
  canvas.fire('pointermove', pointer({ buttons: 0 }));
  input.frame();

  input.enter({ id: 'ruler' });
  assert.deepEqual(tips, [['Кухня', 0, 0], null]);
  input.leave('ruler');
  assert.deepEqual(tips, [['Кухня', 0, 0], null, null]);
});

/** A page whose fingers are told by hand: a press and its release at a time and a place, and the mouse events after it. */
function taps() {
  const { canvas, win } = stage();
  const panel = {};
  const fire = (type, target, at, over = {}) => win.fire(type, pointer({ target, pointerType: 'touch', timeStamp: at, detail: 1, clientX: 100, clientY: 100, ...over }));
  return {
    canvas, panel, fire,
    /** Whether the press itself got through to what it was on. */
    tap(on, at, { held = 60, ...over } = {}) {
      const down = fire('pointerdown', on, at, over);
      fire('pointerup', on, at + held, over);
      return !down.stopped;
    },
    /** Which of the mouse events of a tap reach `on`. */
    after: (on, at) => ['mousedown', 'mouseup', 'click'].filter((type) => {
      const e = fire(type, on, at);
      assert.equal(e.stopped, e.prevented, type);
      return !e.stopped;
    }),
  };
}
const ALL = ['mousedown', 'mouseup', 'click'];

test('what a browser makes of a tap does not reach what the tap opened under the finger', () => {
  const { canvas, panel, tap, after, fire } = taps();
  tap(canvas, 1000);
  assert.deepEqual(after(panel, 1070), []);
  tap(canvas, 2000);
  assert.deepEqual(after(canvas, 2070), ALL, 'the canvas keeps its own');
  tap(canvas, 3000);
  assert.ok(!fire('click', panel, 3070, { detail: 0 }).stopped, 'Enter on a button');
  fire('pointerdown', canvas, 4000, { pointerType: 'mouse' });
  assert.deepEqual(after(panel, 4070), ALL, 'a mouse sends its own');
});

test('a tap takes one click, and none after a while: a later one is somebody else\'s', () => {
  const { canvas, panel, tap, after, fire } = taps();
  tap(canvas, 1000);
  assert.deepEqual(after(panel, 1070), []);
  assert.deepEqual(after(panel, 1100), ALL);
  tap(canvas, 2000);
  assert.deepEqual(after(panel, 2900), ALL);
  fire('pointerdown', canvas, 3000);
  fire('pointercancel', canvas, 3050);
  assert.deepEqual(after(panel, 3100), ALL);
});

test('the second of two quick taps begins on the window the first one opened and presses nothing there', () => {
  const { canvas, panel, tap, after } = taps();
  tap(canvas, 1000);
  assert.deepEqual(after(panel, 1070), []);
  assert.equal(tap(panel, 1150, { clientX: 108 }), false);
  assert.deepEqual(after(panel, 1220), []);
  assert.equal(tap(panel, 1300), false, 'a third one too');
  assert.deepEqual(after(panel, 1370), []);
  assert.equal(tap(panel, 1450), true, 'but the row does not go on for ever');
  assert.deepEqual(after(panel, 1520), ALL);
});

test('a button pressed on purpose after a tap on the scene works', () => {
  for (const [what, at, over] of [['at the pace of a hand', 1500, {}], ['at once, beside it', 1150, { clientX: 140 }], ['with a mouse', 1150, { pointerType: 'mouse' }]]) {
    const { canvas, panel, tap, after } = taps();
    tap(canvas, 1000);
    after(panel, 1070);
    assert.equal(tap(panel, at, over), true, what);
    assert.deepEqual(after(panel, at + 70), ALL, what);
  }
  // a finger that led the map and left it over a button
  const led = taps();
  led.fire('pointerdown', led.canvas, 1000, { clientX: 300 });
  led.fire('pointerup', led.canvas, 1100);
  led.after(led.panel, 1110);
  assert.equal(led.tap(led.panel, 1250), true);
  assert.deepEqual(led.after(led.panel, 1320), ALL);
  // the menu of a held finger was there before the finger left
  const { canvas, panel, tap, after } = taps();
  tap(canvas, 1000, { held: 800 });
  assert.equal(tap(panel, 1950), true);
  assert.deepEqual(after(panel, 2020), ALL);
});

test('the methods work when handed around without the object', () => {
  const { input } = stage();
  const { enter, leave, mode, layer, shortcut, bindKey, onMode } = input;
  const heard = [];

  onMode((id) => heard.push(id));
  layer({}, 0)();
  shortcut(() => false)();
  bindKey('KeyR', () => true)();
  enter({ id: 'move-token' });
  assert.equal(mode(), 'move-token');
  leave('move-token');
  assert.deepEqual(heard, ['move-token', null]);
});
