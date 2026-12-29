// The rows of chips under the discs of the flat map: what they give way to, and whose a press on a chip is. The real table,
// store and layer on a fake socket; the map's view is a stand-in, 40 px to a metre, a cell of 60 px.

import { click, dom, FakeEvent } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { card, gm, settle, sheet, snapshot, tableBench, token } = await import('../../engine/table/ui/bench.mjs');
const { attachTokens2d } = await import('./layer.ts');
const { attachTokenHud2d } = await import('./hud.ts');
const { createFloors } = await import('../../engine/floors/core.ts');
const { createInputCore } = await import('../../engine/input-core.ts');

globalThis.PointerEvent = class extends FakeEvent {
  constructor(type, init) {
    super(type, { bubbles: true, button: init.button, clientX: init.clientX, clientY: init.clientY, pointerId: init.pointerId, pointerType: init.pointerType });
  }
};

const S = 40;
const brush = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ width: 40, addColorStop() {} })), set: (o, k, v) => ((o[k] = v), true) });

const make = document.createElement.bind(document);
document.createElement = (tag) => (tag === 'canvas' ? Object.assign(make(tag), { getContext: brush }) : make(tag));

/** «Рин» with one condition and «Гоблин» on the cell below, «Лея» two cells to the right. */
const HEAP = {
  you: { role: 'gm', name: 'Ведущий' },
  chars: [gm('rin', 'Рин', { conditions: [{ id: 'prone', n: null, rounds: null }] }), gm('goblin', 'Гоблин'), gm('leya', 'Лея')],
  tokens: [token('t-rin', 'rin', { p: [0, 0, 0] }), token('t-goblin', 'goblin', { p: [0, 0, 1.5] }), token('t-leya', 'leya', { p: [3, 0, 0] })],
};

async function setup(t, table = HEAP) {
  dom.reset();
  const b = tableBench({ role: table.you.role });
  const { ctx } = b.app;
  const root = document.createElement('div');
  document.body.appendChild(root);
  const draws = [];
  let chips = null;
  const view = { x: 0, z: 0, scale: S };
  const toScreen = (x, z) => [100 + x * S, 100 + z * S];
  Object.assign(ctx, {
    map: { grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [] }, size: { w: 60, h: 45 }, root, state: { labels: false },
    floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    toMap: (x, y) => [(x - 100) / S, (y - 100) / S], toScreen, view: () => view, setView() {},
    room: () => ({ x: 0, y: 0, w: 600, h: 450 }), lookAt() {}, locked: () => false, coverPlaces() {}, coverChips: (boxes) => { chips = boxes; },
    addDraw: (layer, fn) => {
      if (layer === 'tokens') draws.push(fn);
      return () => {};
    },
    addFrame: () => () => {}, markDirty() {}, setFigureAt() {}, onView: () => () => {}, onToggle: () => () => {},
  });
  ctx.ui.shell.strip ??= document.createElement('div');
  ctx.ui.shell.onChange ??= () => () => {};
  const core = createInputCore();
  Object.assign(ctx.input, { layer: core.layer, tap: core.tap });
  const tokens = attachTokens2d(b.table);
  const hud = attachTokenHud2d(b.table, tokens);
  t.after(() => hud.dispose());
  b.connect(snapshot(table));
  await settle();
  const row = document.querySelector('.lc-row');
  row.size = { width: 60, height: 18 };
  const paint = () => {
    for (const fn of draws) fn(brush(), { view, screen: { w: 600, h: 450 }, pad: 0, dpr: 1, moving: false, toScreen });
  };
  /** The middle of the row's top on the next picture. */
  const draw = () => {
    paint();
    return row.style.getPropertyValue('transform').match(/-?[\d.]+(?=px)/g).map(Number);
  };
  return { b, core, tokens, draw, chips: () => chips, paint, chip: row.querySelector('.lc-chip'), radius: tokens.radius('t-rin') * S };
}

test('a row leaves the face of the figure below alone, unless that one is not to be seen here: nothing tells of it', async (t) => {
  const s = await setup(t);
  const own = 100 + s.radius + 6;
  const lifted = s.draw()[1];
  assert.ok(lifted < own - 1, `${lifted} is over ${own}`);
  s.tokens.setPoses(new Map([['t-goblin', { dx: 0, dz: 0, turn: 0, scale: 1, alpha: 0, chrome: true }]]));
  assert.equal(s.tokens.shows('t-goblin'), false);
  assert.ok(Math.abs(s.draw()[1] - own) < 0.6, 'an effect made it invisible');
  s.tokens.setPoses(new Map());
  assert.equal(s.draw()[1], lifted);
  s.tokens.hidePlates((id) => id === 't-goblin');
  assert.ok(Math.abs(s.draw()[1] - own) < 0.6, 'the fog has it');
});

/** The page's own arbiter behind the canvas, and the presses on a chip as a finger makes them. */
function pressed(t, s) {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  document.elementsFromPoint = () => [s.chip, canvas];
  t.after(() => { delete document.elementsFromPoint; });
  const p = (x, y, over) => ({ id: 7, x, y, button: 0, buttons: 1, mouse: false, alt: false, shift: false, ctrl: false, t: 0, ...over });
  const passed = [];
  canvas.addEventListener('pointerdown', (e) => passed.push(s.core.down(p(e.clientX, e.clientY))));
  const down = (x, y) => s.chip.dispatchEvent(new FakeEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, pointerId: 7, button: 0, pointerType: 'touch' }));
  const up = (x, y) => {
    s.core.up(p(x, y, { buttons: 0 }));
    dom.flush();
  };
  return {
    passed, down, up,
    tap(x, y) {
      down(x, y);
      up(x, y);
      // what the browser makes of the release lies on the chip
      click(s.chip, { detail: 1 });
      return s.chip.getAttribute('aria-expanded');
    },
    drag(x, y, dx) {
      down(x, y);
      s.core.move(p(x + dx, y));
      s.core.frame();
      const id = s.b.table.store.selection();
      up(x + dx, y);
      return id;
    },
  };
}

test('a short press on a chip opens it, on another\'s face too; a drag from there leads that figurine, beside the faces the map', async (t) => {
  const s = await setup(t);
  s.draw();
  const { passed, tap, drag } = pressed(t, s);
  // the face of the goblin begins 60 px below the middle of Rin, less his radius
  const face = [100, 160 - s.radius + 3];
  const beside = [140, 160 - s.radius - 3];
  assert.equal(tap(...face), 'true');
  assert.equal(tap(...face), 'false');
  assert.equal(s.b.table.store.selection(), null, 'the press is the chip\'s: nobody is chosen');
  assert.equal(tap(...beside), 'true');
  assert.deepEqual(passed, ['take', 'take', 'pass'], 'the canvas hears every press, or no drag could begin there');
  passed.length = 0;
  drag(...beside, 60);
  assert.deepEqual([passed, s.b.table.store.selection()], [['pass'], null], 'the camera of the map gets it');
  drag(...face, 60);
  assert.equal(s.b.table.store.selection(), 't-goblin');
  assert.equal(s.chip.getAttribute('aria-expanded'), 'true', 'a drag presses no chip');
  click(s.chip, { detail: 0 });
  assert.equal(s.chip.getAttribute('aria-expanded'), 'false', 'the keyboard presses the chip wherever it lies');
});

test('a finger held on a chip opens the menu of the figurine there, and never of one an effect made invisible to this player', async (t) => {
  const table = {
    you: { role: 'player', name: 'Аня' },
    chars: [sheet('rin', 'Рин', { conditions: [{ id: 'prone', n: null, rounds: null }] }), card('goblin', 'Гоблин', { kind: 'npc', hp: null })],
    tokens: [token('t-rin', 'rin', { p: [0, 0, 0] }), token('t-goblin', 'goblin', { p: [0, 0, 1.5] })],
  };
  const s = await setup(t, table);
  s.draw();
  const menus = [];
  s.b.table.records.figurineMenu = (id) => menus.push(id);
  const { down, up, tap } = pressed(t, s);
  const face = [100, 163];
  down(...face);
  assert.equal(s.core.hold(7), true);
  up(...face);
  click(s.chip, { detail: 1 });
  assert.deepEqual([menus, s.chip.getAttribute('aria-expanded')], [['t-goblin'], 'false']);
  s.tokens.setPoses(new Map([['t-goblin', { dx: 0, dz: 0, turn: 0, scale: 1, alpha: 0, chrome: true }]]));
  assert.equal(s.tokens.pick(...face), null);
  down(...face);
  assert.equal(s.core.hold(7), false);
  up(...face);
  assert.deepEqual(menus, ['t-goblin']);
  assert.equal(tap(...face), 'false', 'the long press opened the chip, and a short one closes it');
  s.tokens.setPoses(new Map([['t-rin', { dx: 0, dz: 0, turn: 0, scale: 1, alpha: 0, chrome: true }]]));
  assert.equal(s.tokens.pick(100, 100), 't-rin', 'the own one is still in hand');
});

test('the labels of places hear where the rows of chips stand, and of no row that is not seen', async (t) => {
  const s = await setup(t);
  const [x, y] = s.draw();
  assert.deepEqual(s.chips().map((c) => [c.x, c.y, c.w, c.h].map(Math.round)), [[x - 30, y, 60, 18].map(Math.round)]);
  s.b.delta({ chars: [gm('rin', 'Рин', { rev: 2, conditions: [] })] });
  dom.flush();
  s.paint();
  assert.deepEqual(s.chips(), []);
  // and of a name that hangs under its figurine
  const name = { id: 't-rin', x: 10, y: 20, w: 90, h: 22 };
  s.tokens.platesUnder = () => [name];
  s.paint();
  assert.deepEqual(s.chips(), [name]);
});

const FADED = { dx: 0, dz: 0, turn: 0, scale: 1, alpha: 0, chrome: true };
const EFFECT = { id: 'e1', block: { type: 'code', effect: 'contour' }, color: '#ffffff', t0: 0, seed: 1, name: 'Туман', by: 't-foe', ends: null };

for (const [who, you] of [['a player', { role: 'player', name: 'Аня' }], ['a television', { role: 'player', name: 'Экран', tv: true }]]) {
  test(`${who}: by another's figurine an effect made invisible stands neither a row of chips nor a number of hit points`, async (t) => {
    const foe = (hp) => token('t-foe', 'foe', { p: [3, 0, 3], effects: [EFFECT], hp: { hp, hpMax: 20, hpTemp: 0 } });
    const s = await setup(t, { you, chars: [card('foe', 'Гоблин', { kind: 'npc', hp: null })], tokens: [foe(20)] });
    const row = () => document.querySelector('.lc-row').hidden;
    const numbers = () => document.querySelectorAll('.hp-float').filter((n) => !n.hidden).length;
    const hit = (hp) => {
      s.b.delta({ tokens: [foe(hp)] });
      dom.flush();
      s.paint();
    };
    hit(15);
    assert.deepEqual([row(), numbers()], [false, 1], 'seen');
    s.tokens.setPoses(new Map([['t-foe', FADED]]));
    s.paint();
    assert.deepEqual([row(), numbers()], [true, 0], 'gone with its name');
    hit(9);
    assert.equal(numbers(), 0);
    // an effect that hides the plate alone takes them too
    s.tokens.setPoses(new Map([['t-foe', { ...FADED, alpha: 1, chrome: false }]]));
    s.paint();
    assert.equal(row(), true);
    s.tokens.setPoses(new Map());
    s.paint();
    assert.equal(row(), false);
  });
}

test('the owner of an invisible figurine and the GM keep its chips: they lead it and take the effect off there', async (t) => {
  const own = await setup(t, { you: { role: 'player', name: 'Аня' }, chars: [sheet('rin', 'Рин')], tokens: [token('t-rin', 'rin', { effects: [EFFECT] })] });
  const master = await (async () => {
    own.tokens.setPoses(new Map([['t-rin', FADED]]));
    own.paint();
    assert.equal(document.querySelector('.lc-row').hidden, false);
    return setup(t);
  })();
  master.tokens.setPoses(new Map([['t-rin', FADED]]));
  master.paint();
  assert.equal(document.querySelector('.lc-row').hidden, false);
});
