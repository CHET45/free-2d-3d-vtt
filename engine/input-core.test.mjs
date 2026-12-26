// The arbiter is fed plain pointer samples here, the way the DOM binding feeds it: no canvas, no events.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OVER_MODE, TAP_MS, TAP_PX, TAP_TOUCH_PX, createInputCore } from './input-core.ts';

/** A pointer sample: the mouse with its left button held, unless told otherwise. */
const ptr = (x, y, over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
/** The mouse moving with no button held. */
const free = (x, y) => ptr(x, y, { buttons: 0 });
const finger = (id, x, y, over = {}) => ptr(x, y, { id, mouse: false, ...over });
const key = (code, over = {}) => ({ code, key: code, shift: false, repeat: false, ...over });

/** A gesture that writes down what it is told. */
function recorder(cursor) {
  const log = [];
  const gesture = {
    move: (p) => log.push(`move ${p.x},${p.y}`),
    end: (p, how) => log.push(`${how} ${p.x},${p.y}`),
  };
  if (cursor) gesture.cursor = cursor;
  return { log, gesture };
}

/** A core whose body classes land in a set. */
function coreWithBody() {
  const body = new Set();
  const core = createInputCore({ bodyClass: (name, on) => (on ? body.add(name) : body.delete(name)) });
  return { core, body };
}

/** A layer that counts every question it is asked and takes nothing. */
function idleLayer() {
  const asked = { down: 0, click: 0, hover: 0 };
  const handler = {
    down: () => (asked.down++, null),
    click: () => (asked.click++, false),
    hover: () => (asked.hover++, null),
  };
  return { asked, handler };
}

test('the tap thresholds are the ones the pages have always used', () => {
  assert.equal(TAP_PX, 6);
  assert.equal(TAP_MS, 450);
});

// ── Clicks ────────────────────────────────────────────────────────────────────

test('a press released within the tap radius and the tap time is a click', () => {
  const core = createInputCore();
  const clicks = [];
  core.layer({ click: (p) => (clicks.push([p.x, p.y]), true) }, 0);

  assert.equal(core.down(ptr(10, 10, { t: 1000 })), 'pass');
  core.up(ptr(16, 10, { t: 1449, buttons: 0 }));
  assert.deepEqual(clicks, [[16, 10]]);
});

test('a press that travelled farther than the tap radius is no click', () => {
  const core = createInputCore();
  let clicks = 0;
  core.layer({ click: () => (clicks++, true) }, 0);

  core.down(ptr(10, 10));
  core.up(ptr(16.5, 10, { t: 50 }));
  assert.equal(clicks, 0);
});

test('a finger may roll farther than a mouse: its tap stays a tap, and a drag that asks for less begins sooner', () => {
  const core = createInputCore();
  const ends = [];
  let slack;
  core.layer({ down: () => ({ slack, move() {}, end: (_p, how) => ends.push(how) }) }, 0);
  const drag = (dx, mouse) => {
    core.down(ptr(10, 10, { mouse }));
    core.move(ptr(10 + dx, 10, { mouse }));
    core.frame();
    core.up(ptr(10 + dx, 10, { mouse, buttons: 0 }));
  };
  drag(TAP_TOUCH_PX - 2, false);
  drag(TAP_TOUCH_PX + 1, false);
  drag(TAP_TOUCH_PX - 2, true);
  slack = TAP_PX;
  drag(TAP_TOUCH_PX - 2, false);
  assert.deepEqual(ends, ['tap', 'drop', 'drop', 'drop']);

  const plain = createInputCore();
  let clicks = 0;
  plain.layer({ click: () => (clicks++, true) }, 0);
  for (const mouse of [true, false]) {
    plain.down(ptr(10, 10, { mouse }));
    plain.up(ptr(20, 10, { mouse, t: 50 }));
  }
  assert.equal(clicks, 1, 'the finger alone');
});

test('a press held for the tap time or longer is no click', () => {
  const core = createInputCore();
  let clicks = 0;
  core.layer({ click: () => (clicks++, true) }, 0);

  core.down(ptr(10, 10, { t: 1000 }));
  core.up(ptr(10, 10, { t: 1450 }));
  assert.equal(clicks, 0);
});

test('only the left button clicks', () => {
  const core = createInputCore();
  let clicks = 0;
  let downs = 0;
  core.layer({ down: () => (downs++, null), click: () => (clicks++, true) }, 0);

  assert.equal(core.down(ptr(10, 10, { button: 2, buttons: 2 })), 'pass');
  core.up(ptr(10, 10, { button: 2, buttons: 0, t: 50 }));
  assert.equal(downs, 0, 'a right press is the camera\'s: no handler is asked for a drag');
  assert.equal(clicks, 0);

  // The left button went down first, the right one came up last
  core.down(ptr(10, 10));
  core.up(ptr(10, 10, { button: 2, buttons: 0, t: 50 }));
  assert.equal(clicks, 0);
});

test('a release nobody saw go down does nothing', () => {
  const core = createInputCore();
  let clicks = 0;
  core.layer({ click: () => (clicks++, true) }, 0);

  core.up(ptr(10, 10));
  assert.equal(clicks, 0);
});

test('a pointer that goes down again starts a fresh press', () => {
  const core = createInputCore();
  const clicks = [];
  core.layer({ click: (p) => (clicks.push([p.x, p.y]), true) }, 0);

  // Its first release happened outside the canvas and never arrived
  core.down(ptr(10, 10, { t: 0 }));
  assert.equal(core.down(ptr(200, 200, { t: 5000 })), 'pass');
  core.up(ptr(200, 200, { t: 5100, buttons: 0 }));
  assert.deepEqual(clicks, [[200, 200]]);
});

test('a pointer seen moving with no button held does not count as down', () => {
  const core = createInputCore();
  const { gesture } = recorder();
  let offer = null;
  core.layer({ down: () => offer }, 0);

  // The mouse was released off the window, where no release is reported, and came back
  core.down(ptr(10, 10));
  core.move(free(12, 10));
  offer = gesture;
  assert.equal(core.down(finger(2, 100, 100)), 'take', 'it does not stand in a finger\'s way');
});

// ── Gestures ──────────────────────────────────────────────────────────────────

test('a handler that answers a gesture takes the drag', () => {
  const core = createInputCore();
  const { gesture } = recorder();
  core.layer({ down: () => gesture }, 0);

  assert.equal(core.down(ptr(10, 10)), 'take');
});

test('a drag move arrives once per frame and only beyond the tap radius', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  core.layer({ down: () => gesture }, 0);
  core.down(ptr(0, 0));

  core.move(ptr(3, 0));
  core.move(ptr(5.9, 0));
  assert.equal(core.frame().moved, false);
  assert.deepEqual(log, []);

  core.move(ptr(6, 0));
  core.move(ptr(20, 0));
  core.move(ptr(30, 0));
  assert.deepEqual(log, [], 'nothing is delivered between frames');
  assert.equal(core.frame().moved, true);
  assert.deepEqual(log, ['move 30,0']);

  assert.equal(core.frame().moved, false);
  assert.deepEqual(log, ['move 30,0']);

  // Once it has left the radius, coming back inside is a move like any other
  core.move(ptr(1, 0));
  assert.equal(core.frame().moved, true);
  assert.deepEqual(log, ['move 30,0', 'move 1,0']);
});

test('a drag released inside the tap radius ends as a tap, however long it took', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let clicks = 0;
  core.layer({ down: () => gesture, click: () => (clicks++, true) }, 0);

  core.down(ptr(10, 10, { t: 0 }));
  core.move(ptr(12, 11, { t: 900 }));
  core.frame();
  core.up(ptr(12, 11, { t: 5000, buttons: 0 }));
  assert.deepEqual(log, ['tap 12,11']);
  assert.equal(clicks, 0, 'a taken drag is never a click as well');
});

test('a drag that moved ends as a drop, after the move still waiting for its frame', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let clicks = 0;
  core.layer({ down: () => gesture, click: () => (clicks++, true) }, 0);

  core.down(ptr(0, 0));
  core.move(ptr(50, 0));
  core.up(ptr(50, 0, { buttons: 0, t: 100 }));
  assert.deepEqual(log, ['move 50,0', 'drop 50,0']);
  assert.equal(clicks, 0);

  // The drag is over: its pointer moves and frames deliver nothing more
  core.move(ptr(80, 0));
  assert.equal(core.frame().moved, false);
  assert.deepEqual(log, ['move 50,0', 'drop 50,0']);
});

test('a second finger while a drag is on its way is blocked, and the drag goes on', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let downs = 0;
  core.layer({ down: () => (downs++, gesture) }, 0);

  assert.equal(core.down(finger(1, 0, 0)), 'take');
  core.move(finger(1, 20, 0));
  assert.equal(core.down(finger(2, 100, 100)), 'block');
  assert.equal(downs, 1, 'nobody is asked about the second finger');

  core.move(finger(2, 150, 150));
  core.up(finger(2, 150, 150, { buttons: 0 }));
  core.move(finger(1, 40, 0));
  core.frame();
  core.up(finger(1, 40, 0, { buttons: 0 }));
  assert.deepEqual(log, ['move 40,0', 'drop 40,0']);
});

test('a gesture cannot start while another pointer is down', () => {
  const core = createInputCore();
  const { gesture } = recorder();
  let downs = 0;
  let offer = null;
  core.layer({ down: () => (downs++, offer) }, 0);

  assert.equal(core.down(finger(1, 0, 0)), 'pass');
  offer = gesture;
  assert.equal(core.down(finger(2, 100, 100)), 'pass');
  assert.equal(downs, 1);

  // The first finger lifts; the second still rests on the canvas
  core.up(finger(1, 0, 0, { buttons: 0 }));
  assert.equal(core.down(finger(3, 50, 50)), 'pass');
  assert.equal(downs, 1);

  core.up(finger(2, 100, 100, { buttons: 0 }));
  core.up(finger(3, 50, 50, { buttons: 0 }));
  assert.equal(core.down(finger(4, 50, 50)), 'take');
});

test('a pinch produces no click', () => {
  const core = createInputCore();
  let clicks = 0;
  core.layer({ click: () => (clicks++, true) }, 0);

  core.down(finger(1, 0, 0, { t: 0 }));
  core.down(finger(2, 100, 100, { t: 10 }));
  core.up(finger(2, 100, 100, { t: 60, buttons: 0 }));
  core.up(finger(1, 0, 0, { t: 80, buttons: 0 }));
  assert.equal(clicks, 0);
});

test('a second finger before the first one moved makes a pinch of the drag: it is cancelled and both go to the camera', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let clicks = 0;
  core.layer({ down: () => gesture, click: () => (clicks++, true), hold: () => true }, 0);

  assert.equal(core.down(finger(1, 10, 10)), 'take');
  core.move(finger(1, 10 + TAP_TOUCH_PX - 1, 10));
  assert.equal(core.down(finger(2, 90, 10)), 'pinch');
  assert.deepEqual(log, [`cancel ${10 + TAP_TOUCH_PX - 1},10`], 'no move was ever told');
  assert.equal(core.dragging(), false);

  // the fingers spread: nothing of it is a drag, a click or a held finger, and a third finger takes nothing either
  core.move(finger(1, 0, 10));
  core.move(finger(2, 200, 10));
  assert.equal(core.frame().moved, false);
  assert.equal(core.hold(1), false);
  assert.equal(core.down(finger(3, 10, 10)), 'pass');
  for (const id of [1, 2, 3]) core.up(finger(id, 10, 10, { buttons: 0, t: 50 }));
  assert.equal(log.length, 1);
  assert.equal(clicks, 0);
  assert.equal(core.down(finger(4, 10, 10)), 'take', 'with every finger up a figurine is taken as before');
});

test('a tool gives its stroke back to a pinch too, and stays on; a mouse and a finger make none', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  core.enter({ id: 'pencil', down: () => gesture });
  core.down(finger(1, 10, 10));
  assert.equal(core.down(finger(2, 90, 10)), 'pinch');
  assert.deepEqual(log, ['cancel 10,10']);
  assert.equal(core.mode(), 'pencil');
  core.reset();

  core.down(ptr(10, 10));
  assert.equal(core.down(finger(2, 90, 10)), 'block');
});

// ── Who is asked ──────────────────────────────────────────────────────────────

test('a click goes to the shortcuts first, then to the layers from the highest order down', () => {
  const core = createInputCore();
  const asked = [];
  const answer = { first: false, second: false, high: false, low: true };
  core.layer({ click: () => (asked.push('lowest'), true) }, -5);
  core.layer({ click: () => (asked.push('low'), answer.low) }, 0);
  core.layer({ click: () => (asked.push('high'), answer.high) }, 100);
  core.shortcut(() => (asked.push('first'), answer.first));
  core.shortcut(() => (asked.push('second'), answer.second));
  const click = () => {
    asked.length = 0;
    core.down(ptr(10, 10));
    core.up(ptr(10, 10, { buttons: 0, t: 10 }));
    return [...asked];
  };

  assert.deepEqual(click(), ['first', 'second', 'high', 'low']);
  answer.high = true;
  assert.deepEqual(click(), ['first', 'second', 'high']);
  answer.second = true;
  assert.deepEqual(click(), ['first', 'second']);
  answer.first = true;
  assert.deepEqual(click(), ['first']);
});

test('layers of one order are asked in the order they came', () => {
  const core = createInputCore();
  const asked = [];
  core.layer({ click: () => (asked.push('a'), false) }, 10);
  core.layer({ click: () => (asked.push('b'), false) }, 10);
  core.layer({ click: () => (asked.push('c'), false) }, 10);

  core.down(ptr(10, 10));
  core.up(ptr(10, 10, { buttons: 0, t: 10 }));
  assert.deepEqual(asked, ['a', 'b', 'c']);
});

test('a drag is offered to the layers from the highest order down until one takes it', () => {
  const core = createInputCore();
  const asked = [];
  const { gesture } = recorder();
  core.layer({ down: () => (asked.push('low'), gesture) }, 0);
  core.layer({ down: () => (asked.push('high'), null) }, 100);
  core.layer({ down: () => (asked.push('mid'), gesture) }, 50);

  assert.equal(core.down(ptr(10, 10)), 'take');
  assert.deepEqual(asked, ['high', 'mid']);
});

test('what a registration returned takes it back', () => {
  const core = createInputCore();
  const asked = [];
  const offLayer = core.layer({ click: () => (asked.push('layer'), true) }, 0);
  const offShortcut = core.shortcut(() => (asked.push('shortcut'), false));
  const offKey = core.bindKey('KeyR', () => (asked.push('key'), true));
  const offMode = core.onMode((id) => asked.push(`mode ${id}`));
  offLayer();
  offShortcut();
  offKey();
  offMode();

  core.down(ptr(10, 10));
  core.up(ptr(10, 10, { buttons: 0, t: 10 }));
  assert.equal(core.key(key('KeyR')), false);
  core.enter({ id: 'ruler' });
  assert.deepEqual(asked, []);
});

test('a handler taken back while the chain runs is not asked', () => {
  const core = createInputCore();
  const asked = [];
  let offLow = () => {};
  core.layer({ click: () => (asked.push('high'), offLow(), false) }, 10);
  offLow = core.layer({ click: () => (asked.push('low'), true) }, 0);

  core.down(ptr(10, 10));
  core.up(ptr(10, 10, { buttons: 0, t: 10 }));
  assert.deepEqual(asked, ['high']);
});

// ── Modes ─────────────────────────────────────────────────────────────────────

test('with a mode on, layers get no downs, clicks or hovers', () => {
  const core = createInputCore();
  const { asked, handler } = idleLayer();
  core.layer(handler, 100);
  const seen = [];
  core.enter({
    id: 'ruler',
    down: () => (seen.push('down'), null),
    click: () => (seen.push('click'), false),
    hover: () => (seen.push('hover'), null),
  });

  core.move(free(10, 10));
  core.frame();
  assert.equal(core.down(ptr(10, 10)), 'pass');
  core.up(ptr(10, 10, { buttons: 0, t: 10 }));
  assert.deepEqual(seen, ['hover', 'down', 'click']);
  assert.deepEqual(asked, { down: 0, click: 0, hover: 0 }, 'a mode that did not use the click still keeps it from the layers');
});

test('a shortcut is asked before the mode', () => {
  const core = createInputCore();
  const asked = [];
  let used = false;
  core.shortcut(() => (asked.push('shortcut'), used));
  core.enter({ id: 'ruler', click: () => (asked.push('mode'), true) });
  const click = () => {
    asked.length = 0;
    core.down(ptr(10, 10));
    core.up(ptr(10, 10, { buttons: 0, t: 10 }));
    return [...asked];
  };

  assert.deepEqual(click(), ['shortcut', 'mode']);
  used = true;
  assert.deepEqual(click(), ['shortcut']);
});

test('a mode sets tool-on and its own body class, and reports itself', () => {
  const { core, body } = coreWithBody();
  const heard = [];
  core.onMode((id) => heard.push(id));
  assert.equal(core.mode(), null);

  core.enter({ id: 'ruler', bodyClass: 'measuring' });
  assert.equal(core.mode(), 'ruler');
  assert.deepEqual([...body].sort(), ['measuring', 'tool-on']);

  core.leave('ruler');
  assert.equal(core.mode(), null);
  assert.deepEqual([...body], []);
  assert.deepEqual(heard, ['ruler', null]);
});

test('entering over a mode: the new one is current when the old one exits, and the body classes swap', () => {
  const { core, body } = coreWithBody();
  const heard = [];
  const exits = [];
  core.onMode((id) => heard.push(id));
  core.enter({ id: 'ruler', bodyClass: 'measuring', exit: (why) => exits.push([why, core.mode()]) });
  core.enter({ id: 'mark', bodyClass: 'marking' });

  assert.deepEqual(exits, [['replaced', 'mark']]);
  assert.deepEqual([...body].sort(), ['marking', 'tool-on']);
  assert.deepEqual(heard, ['ruler', 'mark']);
});

test('a listener that changes the mode leaves every listener with the mode that is on, the later ones too', () => {
  const { core, body } = coreWithBody();
  const heard = [];
  core.onMode((id) => {
    heard.push(['first', id]);
    if (id === 'ruler') core.enter({ id: 'mark', bodyClass: 'marking' });
  });
  core.onMode((id) => heard.push(['second', id]));
  core.enter({ id: 'ruler', bodyClass: 'measuring' });

  assert.equal(core.mode(), 'mark');
  assert.deepEqual([...body].sort(), ['marking', 'tool-on']);
  assert.deepEqual(heard, [['first', 'ruler'], ['first', 'mark'], ['second', 'mark']]);
});

test('entering a mode ends a running drag as cancelled', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let clicks = 0;
  core.layer({ down: () => gesture, click: () => (clicks++, true) }, 0);

  core.down(ptr(0, 0));
  core.move(ptr(50, 0));
  core.enter({ id: 'ruler', click: () => (clicks++, true) });
  assert.deepEqual(log, ['cancel 50,0'], 'the last known pointer, and no move delivered on the way out');

  core.frame();
  core.move(ptr(60, 0));
  core.frame();
  core.up(ptr(60, 0, { buttons: 0, t: 10 }));
  assert.deepEqual(log, ['cancel 50,0']);
  assert.equal(clicks, 0);
});

test('a drag cancelled by a mode keeps its pointer down for everyone else', () => {
  const core = createInputCore();
  const { gesture } = recorder();
  core.layer({ down: () => gesture }, 0);
  let downs = 0;

  core.down(finger(1, 0, 0));
  core.enter({ id: 'place-token', down: () => (downs++, null) });
  assert.equal(core.down(finger(2, 100, 100)), 'pass');
  assert.equal(downs, 0, 'the first finger still rests on the canvas');

  core.up(finger(1, 0, 0, { buttons: 0 }));
  core.up(finger(2, 100, 100, { buttons: 0 }));
  core.down(finger(3, 50, 50));
  assert.equal(downs, 1);
});

test('a move delivered at the release that starts a tool ends the drag once, and the lifted pointer is not kept as resting', () => {
  const core = createInputCore();
  const log = [];
  const starter = {
    move: (p) => {
      log.push(`move ${p.x},${p.y}`);
      core.enter({ id: 'ruler' });
    },
    end: (p, how) => log.push(`${how} ${p.x},${p.y}`),
  };
  let offer = starter;
  core.layer({ down: () => offer }, 0);

  core.down(finger(1, 0, 0));
  core.move(finger(1, 50, 0));
  core.up(finger(1, 50, 0, { buttons: 0 }));
  assert.deepEqual(log, ['move 50,0', 'cancel 50,0']);

  core.leave('ruler');
  offer = recorder().gesture;
  assert.equal(core.down(finger(2, 0, 0)), 'take', 'the finger that was lifted does not stand in the way of the next one');
});

test('a mode that throws on its way out is gone all the same, and the body classes follow', () => {
  const { core, body } = coreWithBody();
  const heard = [];
  core.onMode((id) => heard.push(id));
  const broken = {
    id: 'ruler',
    bodyClass: 'measuring',
    exit: () => {
      throw new Error('broken tool');
    },
  };

  core.enter(broken);
  assert.throws(() => core.enter({ id: 'mark', bodyClass: 'marking' }), /broken tool/);
  assert.equal(core.mode(), 'mark');
  assert.deepEqual([...body].sort(), ['marking', 'tool-on']);

  core.enter(broken);
  assert.throws(() => core.key(key('Escape')), /broken tool/);
  assert.equal(core.mode(), null);
  assert.deepEqual([...body], []);
  assert.deepEqual(heard, ['ruler', 'mark', 'ruler', null]);
});

test('leave makes the core idle before the mode hears of it', () => {
  const { core, body } = coreWithBody();
  const exits = [];
  core.enter({ id: 'ruler', bodyClass: 'measuring', exit: (why) => exits.push([why, core.mode()]) });

  core.leave('mark');
  assert.equal(core.mode(), 'ruler', 'only the current mode can be left');
  core.leave('ruler');
  assert.deepEqual(exits, [['leave', null]]);
  assert.deepEqual([...body], []);
});

test('leave inside exit is harmless', () => {
  const core = createInputCore();
  const exits = [];
  const ruler = { id: 'ruler', exit: (why) => (exits.push(why), core.leave('ruler')) };

  core.enter(ruler);
  core.enter({ id: 'mark' });
  assert.deepEqual(exits, ['replaced']);
  assert.equal(core.mode(), 'mark');

  core.enter(ruler);
  assert.equal(core.key(key('Escape')), true);
  assert.deepEqual(exits, ['replaced', 'cancel']);
  assert.equal(core.mode(), null);

  core.enter(ruler);
  core.leave('ruler');
  assert.deepEqual(exits, ['replaced', 'cancel', 'leave']);
  assert.equal(core.mode(), null);
});

test('a mode replaced by one of the same id cannot end its successor from exit', () => {
  const core = createInputCore();
  const exits = [];
  core.enter({ id: 'aim', exit: (why) => (exits.push(`first ${why}`), core.leave('aim')) });
  core.enter({ id: 'aim', exit: (why) => exits.push(`second ${why}`) });

  assert.deepEqual(exits, ['first replaced']);
  assert.equal(core.mode(), 'aim');
});

test('entering the mode that is already on changes nothing', () => {
  const { core, body } = coreWithBody();
  const heard = [];
  const exits = [];
  const ruler = { id: 'ruler', bodyClass: 'measuring', exit: (why) => exits.push(why) };
  core.enter(ruler);
  core.onMode((id) => heard.push(id));

  core.enter(ruler);
  assert.deepEqual(exits, []);
  assert.deepEqual(heard, []);
  assert.equal(core.mode(), 'ruler');
  assert.deepEqual([...body].sort(), ['measuring', 'tool-on']);
});

test('a mode may take a drag itself, and the drag ends with the mode', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  const order = [];
  core.enter({ id: 'draw', down: () => gesture, exit: (why) => order.push(`exit ${why}`) });

  assert.equal(core.down(ptr(0, 0)), 'take');
  core.move(ptr(30, 0));
  gesture.end = (p, how) => order.push(`${how} ${p.x},${p.y}`);
  assert.equal(core.key(key('Escape')), true);
  assert.deepEqual(order, ['exit cancel', 'cancel 30,0']);
  assert.deepEqual(log, []);
});

// ── Keys ──────────────────────────────────────────────────────────────────────

test('a key goes to the mode first', () => {
  const core = createInputCore();
  const asked = [];
  core.bindKey('Backspace', () => (asked.push('binding'), true));
  core.enter({ id: 'ruler', key: (k) => (asked.push(`mode ${k.code}`), k.code === 'Backspace') });

  assert.equal(core.key(key('Backspace')), true);
  assert.deepEqual(asked, ['mode Backspace']);
});

test('an Escape the mode did not use ends the mode and goes no further', () => {
  const core = createInputCore();
  const asked = [];
  const exits = [];
  let path = true;
  core.bindKey('Escape', () => (asked.push('binding'), true));
  core.enter({ id: 'ruler', key: (k) => k.code === 'Escape' && path, exit: (why) => exits.push(why) });

  assert.equal(core.key(key('Escape')), true);
  assert.equal(core.mode(), 'ruler', 'the mode used it: it stays');

  path = false;
  assert.equal(core.key(key('Escape')), true);
  assert.equal(core.mode(), null);
  assert.deepEqual(exits, ['cancel']);
  assert.deepEqual(asked, [], 'one press, one effect');

  assert.equal(core.key(key('Escape')), true);
  assert.deepEqual(asked, ['binding'], 'with no mode Escape goes to the bindings');
});

test('a binding at OVER_MODE or above is asked before the mode, the rest after it', () => {
  const core = createInputCore();
  const asked = [];
  let open = true;
  core.bindKey('Escape', () => (asked.push('over'), open), OVER_MODE);
  core.bindKey('Escape', () => (asked.push('dock'), true), 15);
  core.enter({ id: 'ruler', key: (k) => (asked.push('mode'), false) });

  assert.equal(core.key(key('Escape')), true);
  assert.deepEqual(asked, ['over'], 'what stands over everything takes it first');
  assert.equal(core.mode(), 'ruler');

  open = false;
  asked.length = 0;
  assert.equal(core.key(key('Escape')), true);
  assert.deepEqual(asked, ['over', 'mode'], 'unused above, the mode is asked, and its unused Escape ends it');
  assert.equal(core.mode(), null);

  asked.length = 0;
  assert.equal(core.key(key('Escape')), true);
  assert.deepEqual(asked, ['over', 'dock'], 'no mode: from the top down, each asked once');
});

test('a key the mode did not use goes on to the bindings', () => {
  const core = createInputCore();
  const asked = [];
  core.bindKey('KeyR', () => (asked.push('binding'), true));
  core.enter({ id: 'aim', key: () => false });

  assert.equal(core.key(key('KeyR')), true);
  assert.deepEqual(asked, ['binding']);
  assert.equal(core.mode(), 'aim');
});

test('bindings of a key run from the highest order down until one returns true', () => {
  const core = createInputCore();
  const asked = [];
  const answer = { drag: false, sheet: true };
  core.bindKey('Escape', () => (asked.push('selection'), true), 10);
  core.bindKey('Escape', () => (asked.push('drag'), answer.drag), 30);
  core.bindKey('Escape', () => (asked.push('sheet'), answer.sheet), 20);
  core.bindKey('KeyQ', () => (asked.push('turn'), true));
  const press = () => {
    asked.length = 0;
    return [core.key(key('Escape')), ...asked];
  };

  assert.deepEqual(press(), [true, 'drag', 'sheet']);
  answer.sheet = false;
  assert.deepEqual(press(), [true, 'drag', 'sheet', 'selection']);
  answer.drag = true;
  assert.deepEqual(press(), [true, 'drag']);
});

test('a binding that returns nothing does not stop the chain, and an unused key is reported unused', () => {
  const core = createInputCore();
  const asked = [];
  core.bindKey('KeyE', () => void asked.push('first'));
  core.bindKey('KeyE', () => (asked.push('second'), false));

  assert.equal(core.key(key('KeyE')), false);
  assert.deepEqual(asked, ['first', 'second'], 'the default order is 0: they run as they came');
  assert.equal(core.key(key('KeyZ')), false);
});

test('a binding gets the whole key press', () => {
  const core = createInputCore();
  const seen = [];
  core.bindKey('KeyR', (k) => (seen.push(k), true));

  core.key(key('KeyR', { key: 'к', shift: true, repeat: true }));
  assert.deepEqual(seen, [{ code: 'KeyR', key: 'к', shift: true, repeat: true }]);
});

// ── Frame: hover and cursor ───────────────────────────────────────────────────

test('a frame reports the hover once per mouse move', () => {
  const core = createInputCore();
  const asked = [];
  core.layer({ hover: (p) => (asked.push([p.x, p.y]), { tip: 'Кухня', cursor: 'pointer' }) }, 0);

  assert.equal(core.frame().hover, null);
  core.move(free(10, 10));
  core.move(free(20, 20));
  assert.deepEqual(core.frame().hover, { x: 20, y: 20, hover: { tip: 'Кухня', cursor: 'pointer' } });
  assert.deepEqual(asked, [[20, 20]]);
  assert.equal(core.frame().hover, null);
  assert.deepEqual(asked, [[20, 20]]);
});

test('a hover goes down the layers until one answers', () => {
  const core = createInputCore();
  const asked = [];
  let token = null;
  core.layer({ hover: () => (asked.push('lowest'), { tip: 'x' }) }, -1);
  core.layer({ hover: () => (asked.push('places'), { tip: 'Колодец' }) }, 0);
  core.layer({ hover: () => (asked.push('tokens'), token) }, 100);

  core.move(free(10, 10));
  assert.deepEqual(core.frame().hover, { x: 10, y: 10, hover: { tip: 'Колодец' } });
  assert.deepEqual(asked, ['tokens', 'places']);

  token = { tip: 'Гоблин', cursor: 'grab' };
  asked.length = 0;
  core.move(free(11, 10));
  assert.deepEqual(core.frame().hover?.hover, token);
  assert.deepEqual(asked, ['tokens']);
});

test('a move nobody answers still reports, so the tooltip can hide', () => {
  const core = createInputCore();
  core.layer({ hover: () => null }, 0);

  core.move(free(10, 10));
  assert.deepEqual(core.frame().hover, { x: 10, y: 10, hover: null });
});

test('only a mouse with no button held hovers', () => {
  const core = createInputCore();
  let hovers = 0;
  core.layer({ hover: () => (hovers++, null) }, 0);

  core.move(finger(7, 10, 10));
  core.move(ptr(10, 10));
  assert.equal(core.frame().hover, null);
  assert.equal(hovers, 0);
});

test('a press drops the hover still waiting for its frame', () => {
  const core = createInputCore();
  let hovers = 0;
  core.layer({ hover: () => (hovers++, { tip: 'Кухня' }) }, 0);

  core.move(free(10, 10));
  core.down(ptr(10, 10));
  assert.equal(core.frame().hover, null);
  assert.equal(hovers, 0);
});

test('the cursor is the gesture\'s, else the hover\'s, else the mode\'s, else grab', () => {
  const core = createInputCore();
  let hover = null;
  let offer = null;
  core.layer({ down: () => offer, hover: () => hover }, 0);
  assert.equal(core.frame().cursor, 'grab');

  hover = { tip: 'Кухня', cursor: 'pointer' };
  core.move(free(10, 10));
  assert.equal(core.frame().cursor, 'pointer');
  assert.equal(core.frame().cursor, 'pointer', 'it lasts until the mouse moves again');

  offer = recorder().gesture;
  core.down(ptr(10, 10));
  assert.equal(core.frame().cursor, 'grabbing');
  core.up(ptr(10, 10, { buttons: 0 }));
  offer = recorder('move').gesture;
  core.down(ptr(10, 10));
  assert.equal(core.frame().cursor, 'move');
  core.up(ptr(10, 10, { buttons: 0 }));
  assert.equal(core.frame().cursor, 'pointer');

  hover = null;
  core.move(free(300, 300));
  assert.equal(core.frame().cursor, 'grab');
});

test('a mode shows a crosshair unless it or its hover says otherwise', () => {
  const core = createInputCore();
  core.layer({ hover: () => ({ cursor: 'pointer' }) }, 0);
  core.move(free(10, 10));
  assert.equal(core.frame().cursor, 'pointer');

  let hover = null;
  core.enter({ id: 'ruler', hover: () => hover });
  assert.equal(core.frame().cursor, 'crosshair', 'what a layer answered before the mode is forgotten');

  hover = { tip: 'Следующая точка', cursor: 'cell' };
  core.move(free(11, 10));
  assert.equal(core.frame().cursor, 'cell');

  core.enter({ id: 'place-token', cursor: 'copy' });
  assert.equal(core.frame().cursor, 'copy');
  core.leave('place-token');
  assert.equal(core.frame().cursor, 'grab');
});

// ── Pointers that go away ─────────────────────────────────────────────────────

test('a cancelled pointer ends its gesture as cancelled', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  core.layer({ down: () => gesture }, 0);

  core.down(finger(1, 0, 0));
  core.move(finger(1, 40, 0));
  core.cancel(2);
  assert.deepEqual(log, []);
  core.cancel(1);
  assert.deepEqual(log, ['cancel 40,0']);

  assert.equal(core.down(finger(3, 0, 0)), 'take', 'the canvas is free again');
});

test('a cancelled pointer is no click', () => {
  const core = createInputCore();
  let clicks = 0;
  core.layer({ click: () => (clicks++, true) }, 0);

  core.down(finger(1, 10, 10));
  core.cancel(1);
  core.up(finger(1, 10, 10, { buttons: 0, t: 10 }));
  assert.equal(clicks, 0);
});

test('reset ends a gesture as cancelled and forgets every press', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let clicks = 0;
  let offer = gesture;
  core.layer({ down: () => offer, click: () => (clicks++, true) }, 0);

  core.down(ptr(0, 0));
  core.move(ptr(40, 0));
  core.reset();
  assert.deepEqual(log, ['cancel 40,0']);

  offer = null;
  core.down(finger(5, 10, 10));
  core.reset();
  core.up(finger(5, 10, 10, { buttons: 0, t: 10 }));
  assert.equal(clicks, 0);

  offer = gesture;
  assert.equal(core.down(finger(6, 0, 0)), 'take', 'no forgotten finger stands in the way');
});

// ── A held finger ─────────────────────────────────────────────────────────────

test('a finger held still is asked about once, and neither a click nor a drop follows', () => {
  const core = createInputCore();
  const log = [];
  core.layer({ click: () => (log.push('click'), true), hold: (p) => (log.push(`hold ${p.x},${p.y}`), true) }, 0);
  core.down(finger(1, 10, 10));
  core.move(finger(1, 14, 10));
  assert.equal(core.hold(1), true);
  assert.equal(core.hold(1), false, 'once');
  core.up(finger(1, 14, 10, { buttons: 0, t: 100 }));
  assert.deepEqual(log, ['hold 14,10']);

  const dragged = createInputCore();
  const r = recorder();
  dragged.layer({ down: () => r.gesture, hold: () => true }, 0);
  dragged.down(finger(1, 10, 10));
  assert.equal(dragged.hold(1), true);
  dragged.move(finger(1, 60, 10));
  dragged.frame();
  dragged.up(finger(1, 60, 10, { buttons: 0 }));
  assert.deepEqual(r.log, ['cancel 10,10'], 'the figurine under the finger stays where it stood');
});

test('no hold for a mouse, a finger that moved, two fingers, a tool, or where nobody uses it', () => {
  let asked = 0;
  const stage = (use = true) => {
    const core = createInputCore();
    core.layer({ hold: () => (asked++, use) }, 0);
    return core;
  };
  const mouse = stage();
  mouse.down(ptr(10, 10));
  assert.equal(mouse.hold(1), false);
  const moved = stage();
  moved.down(finger(1, 10, 10));
  moved.move(finger(1, 10 + TAP_TOUCH_PX + 1, 10));
  assert.equal(moved.hold(1), false);
  const two = stage();
  two.down(finger(1, 10, 10));
  two.down(finger(2, 90, 10));
  assert.equal(two.hold(1), false);
  assert.equal(two.hold(2), false);
  const tool = stage();
  tool.enter({ id: 'pencil' });
  tool.down(finger(1, 10, 10));
  assert.equal(tool.hold(1), false);
  assert.equal(asked, 0);

  const idle = stage(false);
  let clicks = 0;
  idle.layer({ click: () => (clicks++, true) }, 0);
  idle.down(finger(1, 10, 10));
  assert.equal(idle.hold(1), false);
  idle.up(finger(1, 10, 10, { buttons: 0, t: 100 }));
  assert.equal(clicks, 1, 'a hold nobody used changes nothing');
});

// ── A hand without a keyboard ─────────────────────────────────────────────────

test('a kept Shift or Alt reaches the layers and the mode as if the key were down, and says that it is kept', () => {
  const core = createInputCore();
  const seen = [];
  const note = (p) => (seen.push([p.shift, p.alt, p.kept === true]), false);
  core.layer({ click: note, down: (p) => (note(p), null) }, 0);
  const tap = (over = {}) => {
    core.down(finger(1, 10, 10, over));
    core.up(finger(1, 10, 10, { buttons: 0, t: 50, ...over }));
  };
  tap();
  core.keep('shift', true);
  assert.equal(core.kept('shift'), true);
  tap();
  tap({ shift: true });
  core.keep('shift', false);
  core.keep('alt', true);
  core.enter({ id: 'place', click: note });
  tap();
  core.keep('alt', false);
  tap();
  assert.deepEqual(seen, [
    [false, false, false], [false, false, false], [true, false, true], [true, false, true], [true, false, false], [true, false, false],
    [false, true, true], [false, false, false],
  ]);
});

test('a drag begun by a finger goes on with the kept key, and a shortcut hears the real keys alone', () => {
  const core = createInputCore();
  const heard = [];
  const moves = [];
  core.keep('alt', true);
  core.shortcut((p) => (heard.push(p.alt), false), 0);
  core.layer({ down: () => ({ move: (p) => moves.push(p.alt), end: (p) => moves.push(p.alt) }) }, 0);
  core.down(finger(1, 0, 0));
  core.move(finger(1, 40, 0, { t: 10 }));
  core.frame();
  core.up(finger(1, 60, 0, { t: 20, buttons: 0 }));
  assert.ok(moves.length >= 2 && moves.every((v) => v === true), String(moves));
  const other = createInputCore();
  other.keep('alt', true);
  other.shortcut((p) => (heard.push(p.alt), false), 0);
  other.down(finger(1, 0, 0));
  other.up(finger(1, 0, 0, { t: 20, buttons: 0 }));
  assert.deepEqual(heard, [false], 'Alt+click is a mark: a switch for the cells sets none');
});

test('a button stands for a key: the mode answers first, Escape leaves it, and an unused one says so', () => {
  const core = createInputCore();
  const got = [];
  core.bindKey('KeyQ', (k) => (got.push([k.code, k.shift]), true));
  core.keep('shift', true);
  assert.equal(core.press('KeyQ'), true);
  assert.deepEqual(got, [['KeyQ', true]]);
  core.enter({ id: 'ruler', key: (k) => (got.push(k.code), k.code === 'Backspace') });
  assert.equal(core.press('Backspace'), true);
  assert.equal(core.press('Escape'), true);
  assert.equal(core.mode(), null);
  assert.equal(core.press('Backspace'), false);
});

test('a press asked for by a chip over the canvas: its tap goes there, to nobody else, however long it took', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let takes = true;
  const clicks = [];
  core.layer({ down: () => (takes ? gesture : null), click: () => (clicks.push('click'), true) }, 0);
  const taps = [];
  assert.equal(core.tap(1, () => taps.push('none')), false, 'nothing is pressed');
  core.down(finger(1, 10, 10));
  assert.equal(core.tap(1, () => taps.push('drag')), true);
  core.up(finger(1, 12, 10, { buttons: 0, t: 2000 }));
  assert.deepEqual([taps, log, clicks], [['drag'], ['cancel 12,10'], []]);
  takes = false;
  core.down(finger(1, 10, 10));
  core.tap(1, () => taps.push('press'));
  core.up(finger(1, 12, 10, { buttons: 0, t: 2000 }));
  assert.deepEqual([taps, clicks], [['drag', 'press'], []]);
  // the next press is its own
  core.down(finger(1, 10, 10));
  core.up(finger(1, 10, 10, { buttons: 0 }));
  assert.deepEqual([taps.length, clicks], [2, ['click']]);
});

test('a press asked for that turned into a drag, a menu, a pinch or was lost is no tap', () => {
  const core = createInputCore();
  const { log, gesture } = recorder();
  let takes = true;
  let held = 0;
  core.layer({ down: () => (takes ? gesture : null), hold: () => (held++, true) }, 0);
  const taps = [];
  const press = () => {
    core.down(finger(1, 10, 10));
    core.tap(1, () => taps.push(1));
  };
  for (takes of [true, false]) {
    press();
    core.move(finger(1, 60, 10));
    core.up(finger(1, 60, 10, { buttons: 0 }));
    press();
    assert.equal(core.hold(1), true);
    core.up(finger(1, 10, 10, { buttons: 0 }));
    press();
    core.down(finger(2, 90, 90));
    core.up(finger(2, 90, 90, { buttons: 0 }));
    core.up(finger(1, 10, 10, { buttons: 0 }));
    press();
    core.cancel(1);
    core.up(finger(1, 10, 10, { buttons: 0 }));
  }
  assert.deepEqual([taps, held], [[], 2]);
  assert.ok(log.includes('drop 60,10'));
});
