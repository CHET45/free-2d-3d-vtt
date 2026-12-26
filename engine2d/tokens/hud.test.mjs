// The rows of chips under the discs of the flat map: what they give way to, and whose a press on a chip is. The real table,
// store and layer on a fake socket; the map's view is a stand-in, 40 px to a metre, a cell of 60 px.

import { click, dom, FakeEvent } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { gm, settle, snapshot, tableBench, token } = await import('../../engine/table/ui/bench.mjs');
const { attachTokens2d } = await import('./layer.ts');
const { attachTokenHud2d } = await import('./hud.ts');
const { createFloors } = await import('../../engine/floors/core.ts');

globalThis.PointerEvent = class extends FakeEvent {
  constructor(type, init) {
    super(type, { bubbles: true, button: init.button, clientX: init.clientX, clientY: init.clientY, pointerId: init.pointerId, pointerType: init.pointerType });
  }
};

const S = 40;
const brush = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ width: 40, addColorStop() {} })), set: (o, k, v) => ((o[k] = v), true) });

const make = document.createElement.bind(document);
document.createElement = (tag) => (tag === 'canvas' ? Object.assign(make(tag), { getContext: brush }) : make(tag));

/** «Рин» with one condition and «Боб» on the cell below, «Лея» two cells to the right. */
async function setup(t) {
  dom.reset();
  const b = tableBench({ role: 'gm' });
  const { ctx } = b.app;
  const root = document.createElement('div');
  document.body.appendChild(root);
  const draws = [];
  const view = { x: 0, z: 0, scale: S };
  const toScreen = (x, z) => [100 + x * S, 100 + z * S];
  Object.assign(ctx, {
    map: { grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [] }, size: { w: 60, h: 45 }, root, state: { labels: false },
    floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    toMap: (x, y) => [(x - 100) / S, (y - 100) / S], toScreen, view: () => view, setView() {},
    room: () => ({ x: 0, y: 0, w: 600, h: 450 }), lookAt() {}, locked: () => false, coverPlaces() {},
    addDraw: (layer, fn) => {
      if (layer === 'tokens') draws.push(fn);
      return () => {};
    },
    addFrame: () => () => {}, markDirty() {}, setFigureAt() {}, onView: () => () => {}, onToggle: () => () => {},
  });
  ctx.ui.shell.strip ??= document.createElement('div');
  ctx.ui.shell.onChange ??= () => () => {};
  ctx.input.layer = () => () => {};
  const tokens = attachTokens2d(b.table);
  const hud = attachTokenHud2d(b.table, tokens);
  t.after(() => hud.dispose());
  b.connect(snapshot({
    you: { role: 'gm', name: 'Ведущий' },
    chars: [gm('rin', 'Рин', { conditions: [{ id: 'prone', n: null, rounds: null }] }), gm('bob', 'Боб'), gm('leya', 'Лея')],
    tokens: [token('t-rin', 'rin', { p: [0, 0, 0] }), token('t-bob', 'bob', { p: [0, 0, 1.5] }), token('t-leya', 'leya', { p: [3, 0, 0] })],
  }));
  await settle();
  const row = document.querySelector('.lc-row');
  row.size = { width: 60, height: 18 };
  /** The middle of the row's top on the next picture. */
  const draw = () => {
    for (const fn of draws) fn(brush(), { view, screen: { w: 600, h: 450 }, pad: 0, dpr: 1, moving: false, toScreen });
    return row.style.getPropertyValue('transform').match(/-?[\d.]+(?=px)/g).map(Number);
  };
  return { tokens, draw, chip: row.querySelector('.lc-chip'), radius: tokens.radius('t-rin') * S };
}

test('a row leaves the face of the figure below alone, unless that one is not to be seen here: nothing tells of it', async (t) => {
  const s = await setup(t);
  const own = 100 + s.radius + 6;
  const lifted = s.draw()[1];
  assert.ok(lifted < own - 1, `${lifted} is over ${own}`);
  s.tokens.setPoses(new Map([['t-bob', { dx: 0, dz: 0, turn: 0, scale: 1, alpha: 0, chrome: true }]]));
  assert.equal(s.tokens.shows('t-bob'), false);
  assert.ok(Math.abs(s.draw()[1] - own) < 0.6, 'an effect made it invisible');
  s.tokens.setPoses(new Map());
  assert.equal(s.draw()[1], lifted);
  s.tokens.hidePlates((id) => id === 't-bob');
  assert.ok(Math.abs(s.draw()[1] - own) < 0.6, 'the fog has it');
});

test('a press on a chip that lies on another\'s face goes to the map under it, elsewhere it opens the details', async (t) => {
  const s = await setup(t);
  s.draw();
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const heard = [];
  canvas.addEventListener('pointerdown', (e) => heard.push([e.clientX, e.clientY, e.pointerId, e.button]));
  document.elementsFromPoint = () => [s.chip, canvas];
  const press = (x, y) => {
    s.chip.dispatchEvent(new FakeEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, pointerId: 7, button: 0, pointerType: 'touch' }));
    click(s.chip, { detail: 1 });
    return s.chip.getAttribute('aria-expanded');
  };
  // the face of Bob begins 60 px below the middle of Rin, less his radius
  assert.equal(press(100, 160 - s.radius + 3), 'false');
  assert.deepEqual(heard, [[100, 160 - s.radius + 3, 7, 0]]);
  assert.equal(press(125, 160 - s.radius - 3), 'true');
  assert.equal(heard.length, 1);
  click(s.chip, { detail: 0 });
  assert.equal(s.chip.getAttribute('aria-expanded'), 'false', 'the keyboard presses the chip wherever it lies');
  delete document.elementsFromPoint;
});
