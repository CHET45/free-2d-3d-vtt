// A figurine at a door and the click between them: past its own rim it leaves the click, the tap and the hover to a door
// nearer than the rim, and stays the one a drag or an aim takes there. The real table, layer and doors on a fake socket.

import { dom } from '../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, sheet, snapshot, tableBench, token } = await import('../engine/table/ui/bench.mjs');
const { attachTokens2d } = await import('./tokens/layer.ts');
const { attachDoors2d } = await import('./doors.ts');
const { createFloors } = await import('../engine/floors/core.ts');

const SCALE = 20;
/** The door lies on the right side of the cell whose middle is (15.75, 11.25). */
const DOOR = { id: 'door', a: [16.5, 10.5], b: [16.5, 12], open: false };

async function setup({ tokens = [token('t-rin', 'rin', { p: [15.75, 0, 11.25] })], chars = [sheet('rin', 'Рин')], coarse = false, covered = () => false, doors = [DOOR] } = {}) {
  const b = tableBench();
  const { ctx } = b.app;
  const root = document.createElement('div');
  document.body.appendChild(root);
  const view = { x: 0, z: 0, scale: SCALE };
  const layers = [];
  Object.assign(ctx, {
    map: { grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [] }, size: { w: 60, h: 45 }, floors: createFloors({ places: [], image: '' }),
    floorButtons: { hint() {}, setOpener() {}, dispose() {} }, root, state: {}, device: { coarse }, editing: () => false,
    toMap: (x, y) => [x / SCALE, y / SCALE], toScreen: (x, z) => [x * SCALE, z * SCALE], view: () => view, setView() {},
    room: () => ({ x: 0, y: 0, w: 1200, h: 900 }), lookAt() {}, locked: () => false,
    addDraw: () => () => {}, markDirty() {}, setFigureAt() {}, onView: () => () => {}, onToggle: () => () => {}, addFrame: () => () => {},
  });
  ctx.input.layer = (h, order) => {
    layers.push({ h, order });
    layers.sort((p, q) => q.order - p.order);
    return () => {};
  };
  const layer = attachTokens2d(b.table);
  attachDoors2d(b.table, { doors: () => doors, onChange: () => () => {} }, layer, covered);
  b.connect(snapshot({ chars, tokens }));
  await settle();
  const ask = (what, p) => {
    for (const { h } of layers) {
      const used = h[what]?.(p);
      if (used) return used;
    }
    return null;
  };
  const at = (x, z) => ({ id: 1, x: x * SCALE, y: z * SCALE, button: 0, buttons: 1, mouse: !coarse, alt: false, shift: false, ctrl: false, t: 0 });
  return {
    b, layer, at, ask,
    hover: (x, z) => ask('hover', at(x, z)),
    /** What a press that does not move does: the gesture's tap, else a click. */
    tap(x, z) {
      const p = at(x, z);
      const g = ask('down', p);
      if (g) g.end(p, 'tap');
      else ask('click', p);
    },
    opened: () => b.socket.requests('door:set').length,
    chosen: () => b.table.store.selection(),
  };
}

beforeEach(() => dom.reset());

test('a click on the door beside one\'s own figurine opens it, by mouse and by finger; one on the disc chooses the figurine', async () => {
  for (const coarse of [false, true]) {
    const s = await setup({ coarse });
    s.tap(16.5, 11.25);
    assert.deepEqual(s.b.socket.requests('door:set'), [{ id: 'door', open: true }], `coarse: ${coarse}`);
    assert.equal(s.chosen(), null);
    s.tap(16.35, 11.25);
    assert.equal(s.opened(), 1);
    assert.equal(s.chosen(), 't-rin');
    // past the rim on the side without a door it is still the figurine's
    s.b.table.store.select(null);
    s.tap(14.95, 11.25);
    assert.equal(s.chosen(), 't-rin');
    dom.reset();
  }
});

test('the hover says what the click will do; a drag from the door\'s side still takes the figurine, and an aim still finds it there', async () => {
  const s = await setup();
  assert.equal(s.hover(16.5, 11.25).tip, 'Открыть дверь');
  assert.equal(s.hover(16.3, 11.25).cursor, 'grab');
  const g = s.ask('down', s.at(16.5, 11.25));
  g.move(s.at(13.5, 11.25));
  g.end(s.at(13.5, 11.25), 'drop');
  assert.equal(s.opened(), 0);
  assert.deepEqual(s.layer.at('t-rin').map((v) => Math.round(v * 100) / 100), [12.75, 11.25]);
  s.layer.land('t-rin', 15.75, 11.25, 0);
  assert.equal(s.layer.pick(16.5 * SCALE, 11.25 * SCALE), 't-rin');
});

test('a door the GM alone opens says so to the hover beside the figurine and leaves it the click and the tap', async () => {
  for (const coarse of [false, true]) {
    const s = await setup({ coarse, doors: [{ ...DOOR, gm: true }] });
    assert.equal(s.hover(16.5, 11.25).tip, 'Дверь: открывает ведущий');
    s.tap(16.5, 11.25);
    assert.equal(s.opened(), 0, `coarse: ${coarse}`);
    assert.equal(s.chosen(), 't-rin');
    dom.reset();
  }
});

test('two at the door, a small one and one of four cells: the disc under the pointer, else the door', async () => {
  const wide = (cells) => ({ look: { ...sheet('x', 'x').look, scale: cells } });
  const s = await setup({
    chars: [sheet('rin', 'Рин'), sheet('ogre', 'Огр', { ...wide(2), owner: 'Боря' })],
    tokens: [token('t-rin', 'rin', { p: [15.75, 0, 11.25] }), token('t-ogre', 'ogre', { p: [18, 0, 11.25] })],
  });
  const r = s.layer.radius('t-ogre');
  assert.ok(r > 1, 'two cells wide');
  s.tap(16.5, 11.25);
  assert.equal(s.opened(), 1);
  s.tap(18 - r + 0.05, 11.25);
  assert.equal(s.opened(), 1);
  assert.equal(s.chosen(), 't-ogre');
  s.tap(16.5, 11.25);
  assert.equal(s.opened(), 2);
});

test('a door under the fog is not given away beside a figurine: the figurine answers there', async () => {
  const s = await setup({ covered: () => true });
  assert.equal(s.hover(16.5, 11.25).cursor, 'grab');
  assert.equal(s.hover(16.5, 11.25).tip, undefined);
  s.tap(16.5, 11.25);
  assert.equal(s.opened(), 0);
  assert.equal(s.chosen(), 't-rin');
  // nor one the server keeps from the page
  const none = await setup({ doors: [] });
  none.tap(16.5, 11.25);
  assert.equal(none.chosen(), 't-rin');
});
