// A finger carrying a figurine near the edge of the open map: the map slides under it, and the figurine goes on with the
// finger; never a mouse's drag, and it stops once the finger leaves the edge. The real table and store on a fake socket
// and the real layer; the map's view is a stand-in 600 × 450 px whose middle is `view`.

import { byText, click, dom } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, sheet, snapshot, tableBench, token } = await import('../../engine/table/ui/bench.mjs');
const { attachTokens2d } = await import('./layer.ts');
const { createFloors } = await import('../../engine/floors/core.ts');

const GRID = { step: 1.5, offset: [0, 0], show: true, snap: true };

async function setup(dress = () => {}) {
  const b = tableBench();
  const { ctx } = b.app;
  const root = document.createElement('div');
  document.body.appendChild(root);
  dress(root);
  let view = { x: 15, z: 11.25, scale: 20 };
  const frames = new Set();
  Object.assign(ctx, {
    map: { grid: GRID, places: [] }, size: { w: 60, h: 45 }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} }, root, state: {},
    toMap: (x, y) => [view.x + (x - 300) / view.scale, view.z + (y - 225) / view.scale],
    toScreen: (x, z) => [300 + (x - view.x) * view.scale, 225 + (z - view.z) * view.scale],
    view: () => view, setView: (v) => void (view = v),
    room: () => ({ x: 0, y: 0, w: 600, h: 450 }), lookAt() {}, locked: () => false,
    addDraw: () => () => {}, markDirty() {}, setFigureAt() {}, onView: () => () => {}, onToggle: () => () => {},
    addFrame: (fn) => {
      frames.add(fn);
      return () => frames.delete(fn);
    },
  });
  let handler = null;
  ctx.input.layer = (h) => {
    handler = h;
    return () => {};
  };
  b.layer = attachTokens2d(b.table);
  b.connect(snapshot({ chars: [sheet('rin', 'Рин')], tokens: [token('t-rin', 'rin', { p: [15.75, 0, 11.25] })] }));
  await settle();
  const lobby = document.querySelector('.lobby');
  if (lobby) {
    click(byText(lobby, 'button', 'Смотреть без персонажа'));
    dom.flush();
  }
  const tick = (dt = 0.05) => [...frames].map((fn) => fn(dt)).includes(true);
  return { b, view: () => view, frames, tick, handler: () => handler };
}

const at = (x, y, mouse = false) => ({ id: 1, x, y, button: 0, buttons: 1, mouse, alt: false, shift: false, ctrl: false, t: 0 });

beforeEach(() => dom.reset());

test('a finger held at the edge slides the map and carries the figurine on; it stops when the finger leaves the edge', async () => {
  const s = await setup();
  const [x0, y0] = s.b.app.ctx.toScreen(15.75, 11.25);
  const g = s.handler().down(at(x0, y0));
  assert.ok(g, 'the own figurine is taken');
  g.move(at(595, y0));
  const before = s.view().x;
  for (let i = 0; i < 10; i++) assert.equal(s.tick(), true);
  assert.ok(s.view().x > before + 5, `the map slid: ${before} → ${s.view().x}`);
  const p = s.b.table.store.tokens().find((tk) => tk.id === 't-rin').p;
  assert.ok(p[0] > 30, `the figurine went on with the map: ${JSON.stringify(p)}`);
  // the finger leaves the edge: the next frame stops it
  g.move(at(300, y0));
  const still = s.view().x;
  s.tick();
  s.tick();
  assert.equal(s.view().x, still);
  g.end(at(300, y0), 'drop');
});

test('a mouse dragging a figurine to the edge does not slide the map', async () => {
  const s = await setup();
  const [x0, y0] = s.b.app.ctx.toScreen(15.75, 11.25);
  const g = s.handler().down(at(x0, y0, true));
  g.move(at(598, y0, true));
  const before = s.view();
  s.tick();
  s.tick();
  assert.deepEqual(s.view(), before);
  g.end(at(598, y0, true), 'drop');
});

test('a figurine that stands near the edge is nudged there without the map running; pushed on into the edge, it runs', async () => {
  const s = await setup();
  // the figurine is 30 px from the right edge of the open map
  s.b.app.ctx.setView({ x: 15.75 - 270 / 20, z: 11.25, scale: 20 });
  const [x0, y0] = s.b.app.ctx.toScreen(15.75, 11.25);
  assert.equal(x0, 570);
  const g = s.handler().down(at(x0, y0));
  const before = s.view();
  for (const [x, y] of [[x0 - 4, y0 + 30], [x0 + 5, y0 + 40], [x0, y0 + 60]]) {
    g.move(at(x, y));
    s.tick();
    s.tick();
  }
  assert.deepEqual(s.view(), before);
  g.move(at(x0 + 20, y0 + 60));
  s.tick();
  s.tick();
  assert.ok(s.view().x > before.x);
  g.end(at(x0 + 20, y0 + 60), 'drop');
});

test('a figurine pressed right at the edge is led past it: pushed to the very edge of the screen, or held there a moment', async () => {
  for (const [x, wait] of [[599, 0], [590, 1]]) {
    dom.reset();
    const s = await setup();
    // 10 px from the right edge of the open map
    s.b.app.ctx.setView({ x: 15.75 - 290 / 20, z: 11.25, scale: 20 });
    const [x0, y0] = s.b.app.ctx.toScreen(15.75, 11.25);
    const g = s.handler().down(at(x0, y0));
    const before = s.view().x;
    g.move(at(x, y0 + 6));
    if (wait > 0) {
      s.tick();
      assert.equal(s.view().x, before, 'not at once');
      for (let t = 0; t < wait; t += 0.05) s.tick();
    } else s.tick();
    assert.ok(s.view().x > before, String(x));
    g.end(at(x, y0), 'drop');
  }
});

test('the map slides as far in a second on a slow device as on a fast one', async () => {
  const far = async (dt) => {
    dom.reset();
    const s = await setup();
    const [x0, y0] = s.b.app.ctx.toScreen(15.75, 11.25);
    const g = s.handler().down(at(x0, y0));
    g.move(at(599, y0));
    const before = s.view().x;
    for (let t = 0; t < 0.999; t += dt) s.tick(dt);
    g.end(at(599, y0), 'cancel');
    return s.view().x - before;
  };
  const [fast, slow] = [await far(0.02), await far(0.1)];
  assert.ok(Math.abs(fast - slow) < fast * 0.02, `${fast} / ${slow}`);
});

test('a gesture the browser cancels gives the figurine back: to its start, or to where the GM put it meanwhile', async () => {
  for (const gm of [null, [30.75, 0, 30.75]]) {
    dom.reset();
    const s = await setup();
    const [x0, y0] = s.b.app.ctx.toScreen(15.75, 11.25);
    const g = s.handler().down(at(x0, y0));
    g.move(at(x0 + 90, y0));
    await settle();
    if (gm) s.b.socket.fire('token:move', { id: 't-rin', p: gm, ry: 0, final: true });
    g.end(at(x0 + 90, y0), 'cancel');
    await settle();
    const to = gm ?? [15.75, 0, 11.25];
    assert.deepEqual(s.b.table.store.token('t-rin').p, to);
    assert.deepEqual(s.b.socket.requests('token:move').filter((r) => r.final).map((r) => r.p), [to]);
  }
});

test('a double click on the own figurine opens its sheet, on the empty map nothing', async () => {
  const heard = {};
  let above = null;
  let canvas = null;
  const create = document.createElement.bind(document);
  const s = await setup((root) => {
    const top = create('canvas');
    top.className = 'map2d-tools';
    top.addEventListener = (type, fn) => void (heard[type] = fn);
    root.appendChild(top);
    canvas = top;
    // a press that takes a figurine never reaches the canvas's own listeners: input.ts stops it there
    root.addEventListener = (type, fn) => void (type === 'pointerdown' && (above = fn));
  });
  const opened = [];
  s.b.table.openSheet = (o) => void opened.push(o);
  const [x, y] = s.b.app.ctx.toScreen(15.75, 11.25);
  const press = () => above({ button: 0, target: canvas, clientX: x, clientY: y });
  press();
  press();
  heard.dblclick({ button: 0, clientX: x + 200, clientY: y });
  assert.deepEqual(opened, []);
  localStorage.setItem('dnd3d-char:аня', 'rin');
  heard.dblclick({ button: 0, clientX: x, clientY: y });
  assert.deepEqual(opened, [{ char: 'rin', token: 't-rin' }]);
  // the first of two quick clicks used an ability or put a drawing down: the second is a click of its own
  const { input } = s.b.app.ctx;
  input.mode = () => 'aim';
  press();
  input.mode = () => null;
  press();
  heard.dblclick({ button: 0, clientX: x, clientY: y });
  assert.equal(opened.length, 1);
});

test('a right click past every figurine asks for the menu of the spot; a right drag, a tool and a figurine do not', async () => {
  const heard = {};
  const s = await setup((root) => {
    const canvas = document.createElement('canvas');
    canvas.className = 'map2d-tools';
    canvas.addEventListener = (type, fn) => { heard[type] = fn; };
    root.appendChild(canvas);
  });
  const { ctx } = s.b.app;
  const spots = [];
  const menus = [];
  s.b.table.slots.mapMenu = (x, y) => spots.push([x, y]);
  s.b.table.records.figurineMenu = (id) => menus.push(id);
  const right = (x, y, to = x) => {
    heard.pointerdown({ button: 2, clientX: x, clientY: y });
    heard.pointerup({ button: 2, clientX: to, clientY: y });
  };
  const [x, y] = ctx.toScreen(15.75, 11.25);
  right(x + 200, y);
  assert.deepEqual(spots, [[x + 200, y]]);
  right(x + 200, y, x + 240);
  right(x, y);
  assert.deepEqual(menus, ['t-rin']);
  ctx.input.mode = () => 'ruler';
  right(x + 200, y);
  assert.equal(spots.length, 1);
});
