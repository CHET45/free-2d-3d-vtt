// engine/stage-keys.test.mjs
import { dom } from './table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createInputCore } from './input-core.ts';

const { bindStageKeys, BOTTOM_PANEL_PX, createEdgeHold, cycle, edgeShift, enterCasts, enterOnStage, onStage, openStage, PAN_STEP_PX, reachByTab, TOP_ROW_PX, toStage, ZOOM_STEP } = await import('./stage-keys.ts');

beforeEach(() => dom.reset());

const press = (core, code) => core.key({ code, key: code, shift: false, repeat: false });

test('Tab goes through the list from the chosen one, the first when none is, and off its end to nobody', () => {
  assert.equal(cycle(['a', 'b', 'c'], null), 'a');
  assert.equal(cycle(['a', 'b', 'c'], 'a'), 'b');
  assert.equal(cycle(['a', 'b', 'c'], 'c'), null);
  assert.equal(cycle(['a', 'b', 'c'], null, true), 'c');
  assert.equal(cycle(['a', 'b', 'c'], 'a', true), null);
  assert.equal(cycle(['a', 'b'], 'gone'), 'a');
  assert.equal(cycle([], null), null);
});

test('a point near an edge asks the view to move by what it lacks of the room; inside it asks nothing', () => {
  const box = { x: 0, y: 56, w: 1000, h: 600 };
  assert.deepEqual(edgeShift(500, 300, box), [0, 0]);
  assert.deepEqual(edgeShift(950, 300, box), [950 - 920, 0]);
  assert.deepEqual(edgeShift(10, 60, box), [10 - 80, 60 - 136]);
  // a box narrower than twice the room: its middle
  assert.deepEqual(edgeShift(10, 300, { x: 0, y: 0, w: 100, h: 600 }), [10 - 50, 0]);
});

test('the frame of the stage is for the keys: a mouse never sees it, not after a hotkey either', () => {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  let keys = false;
  canvas.matches = (q) => q === ':focus-visible' && keys;
  reachByTab(canvas);
  const on = (type, more = {}) => {
    canvas.dispatchEvent(Object.assign(new Event(type), more));
    return canvas.classList.contains('by-key');
  };
  assert.equal(on('focus'), false, 'by a click');
  keys = true;
  assert.equal(on('keydown', { key: 'r' }), false, 'a hotkey');
  assert.equal(on('keydown', { key: 'Tab' }), true, 'Tab chooses figurines');
  assert.equal(on('pointerdown'), false, 'the mouse again');
  on('blur');
  assert.equal(on('focus'), true, 'reached by Tab');
  assert.equal(on('blur'), false);
});

test('arrows pan and «+», «−» zoom the view, not while it is held, not from a window, not after a figurine took them', () => {
  const core = createInputCore();
  const log = [];
  let locked = false;
  bindStageKeys(core, { pan: (dx, dy) => log.push(['pan', dx, dy]), zoom: (k) => log.push(['zoom', k]), locked: () => locked });
  assert.equal(press(core, 'ArrowLeft'), true);
  assert.equal(press(core, 'ArrowDown'), true);
  press(core, 'Equal');
  press(core, 'NumpadSubtract');
  assert.deepEqual(log, [['pan', -PAN_STEP_PX, 0], ['pan', 0, PAN_STEP_PX], ['zoom', ZOOM_STEP], ['zoom', 1 / ZOOM_STEP]]);
  locked = true;
  assert.equal(press(core, 'ArrowUp'), false);
  locked = false;
  core.bindKey('ArrowUp', () => true, 20);
  press(core, 'ArrowUp');
  assert.equal(log.length, 4, 'the figurine in hand had it');
  const pop = document.createElement('div');
  pop.setAttribute('role', 'dialog');
  const b = document.createElement('button');
  pop.appendChild(b);
  document.body.appendChild(pop);
  b.focus();
  assert.equal(onStage(), false);
  assert.equal(press(core, 'ArrowRight'), false);
  assert.equal(log.length, 4);
});

test('«+» and «−» zoom by the sign too, where a layout keeps them on other keys; what is bound to the key itself goes first', () => {
  const core = createInputCore();
  const log = [];
  bindStageKeys(core, { pan: () => {}, zoom: (k) => log.push(k), locked: () => false });
  const type = (code, key) => core.key({ code, key, shift: false, repeat: false });
  // a German keyboard: «+» right of «Ü», «-» left of the right Shift
  assert.equal(type('BracketRight', '+'), true);
  assert.equal(type('Slash', '-'), true);
  assert.deepEqual(log, [ZOOM_STEP, 1 / ZOOM_STEP]);
  assert.equal(type('Slash', '/'), false);
  assert.equal(type('Alt+Slash', '-'), false, 'with Alt it is the browser\'s');
  log.length = 0;
  // a Nordic one: «+» where others have «−»; a French one: «-» on the six, which is the hotbar's
  type('Minus', '+');
  type('Minus', '-');
  assert.deepEqual(log, [ZOOM_STEP, 1 / ZOOM_STEP]);
  assert.equal(type('Digit6', '-'), false);
  core.bindKey('BracketRight', () => true);
  type('BracketRight', '+');
  type('Equal', '+');
  assert.equal(log.length, 3, 'one press, one step');
});

test('Enter is the stage\'s only when nothing focused would press itself', () => {
  assert.equal(enterOnStage(), true);
  const b = document.createElement('button');
  document.body.appendChild(b);
  b.focus();
  assert.equal(onStage(), true, 'a button of the bars: the arrows still move the view');
  assert.equal(enterOnStage(), false);
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  canvas.focus();
  assert.equal(enterOnStage(), true);
});

test('an edge slides the view once the finger was away from it or goes on into it, not for a nudge beside it', () => {
  // pressed in the middle, then at the right edge
  const far = createEdgeHold();
  assert.deepEqual(far([0, 0]), [0, 0]);
  assert.deepEqual(far([30, 0]), [30, 0]);
  // pressed 20 px deep: a tremble and a nudge along the edge do nothing, further in does, and then any depth
  const near = createEdgeHold();
  for (const x of [20, 24, 29, 16, 25]) assert.deepEqual(near([x, 0]), [0, 0], String(x));
  assert.deepEqual(near([26, 0]), [26, 0]);
  assert.deepEqual(near([12, 0]), [12, 0]);
  // pressed where fewer than ten pixels are left before the screen ends: half of them do
  const brink = createEdgeHold();
  for (const x of [38, 41]) assert.deepEqual(brink([x, 0]), [0, 0], String(x));
  assert.deepEqual(brink([42, 0]), [42, 0]);
  // a finger that rests there wants past it; one that goes along the edge does not
  const still = createEdgeHold();
  for (let i = 0; i < 20; i++) assert.deepEqual(still([20, 0], { x: 355, y: 100 + i * 5 }, 0.1), [0, 0]);
  for (let i = 0; i < 6; i++) still([20, 0], { x: 354, y: 196 }, 0.1);
  assert.deepEqual(still([20, 0], { x: 355, y: 195 }, 0.1), [20, 0]);
  // one edge says nothing of the other
  const corner = createEdgeHold();
  corner([-20, 0]);
  assert.deepEqual(corner([-20, -15]), [0, -15]);
  assert.deepEqual(openStage({ x: 5, y: 10, w: 1000, h: 700 }, 300), { x: 5, y: 10 + TOP_ROW_PX, w: 700, h: 700 - TOP_ROW_PX - BOTTOM_PANEL_PX });
});

test('Enter casts from the stage and from the cell the aim began at; another control keeps its own Enter, and an aim begun by a digit takes the focus to the map', () => {
  const button = (cls, host = document.body) => {
    const b = document.createElement('button');
    b.className = cls;
    host.appendChild(b);
    return b;
  };
  assert.equal(enterCasts(), true);
  button('sl aimed').focus();
  assert.equal(enterCasts(), true);
  const cancel = button('sh-btn');
  cancel.focus();
  assert.equal(enterCasts(), false);
  const map = document.createElement('canvas');
  map.setAttribute('tabindex', '0');
  document.body.appendChild(map);
  reachByTab(map);
  map.matches = (q) => q === ':focus-visible';
  toStage();
  assert.equal(document.activeElement, map);
  assert.equal(map.classList.contains('by-key'), false, 'no frame: a hotkey is not the way of Tab');
  assert.equal(enterCasts(), true);
  const dock = document.createElement('section');
  dock.className = 'sh-dock';
  document.body.appendChild(dock);
  const inDock = button('sh-btn', dock);
  inDock.focus();
  toStage();
  assert.equal(document.activeElement, inDock, 'the focus of a window stays its own');
  assert.equal(enterCasts(), false);
});
