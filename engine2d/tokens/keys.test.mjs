// Leading a figurine on the flat map without a mouse: Tab on the map chooses, the arrows carry it a cell at a time as the
// hand does, Enter puts it, Escape gives it back. The real table and store on a fake socket and the real layer; the
// map's view is a stand-in: a pixel is a map decimetre, a cell is a metre and a half.

import { byText, click, dom, FakeEvent } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, sheet, card, snapshot, tableBench, token } = await import('../../engine/table/ui/bench.mjs');
const { attachTokens2d } = await import('./layer.ts');
const { createFloors } = await import('../../engine/floors/core.ts');
const { bindStageKeys } = await import('../../engine/stage-keys.ts');

const GRID = { step: 1.5, offset: [0, 0], show: true, snap: true };

async function setup(tokens, chars, o = {}) {
  const b = tableBench(o.gm ? { role: 'gm', name: 'Ведущий' } : {});
  const { ctx } = b.app;
  const root = document.createElement('div');
  const top = document.createElement('canvas');
  top.className = 'map2d-tools';
  root.appendChild(top);
  document.body.appendChild(root);
  let view = { x: 30, z: 22, scale: 10 };
  const looks = [];
  Object.assign(ctx, {
    map: { grid: GRID, places: [] }, size: { w: 60, h: 45 }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} }, root, state: {},
    toMap: (x, y) => [x / 10, y / 10], toScreen: (x, z) => [x * 10, z * 10], view: () => view, setView: (v) => void (view = v),
    room: () => ({ x: 0, y: 0, w: 600, h: 450 }), lookAt: (x, z) => looks.push([x, z]), locked: () => false,
    addDraw: () => () => {}, addFrame: () => () => {}, markDirty() {}, setFigureAt() {}, onView: () => () => {}, onToggle: () => () => {},
  });
  ctx.input.layer = () => () => {};
  const pans = [];
  bindStageKeys(ctx.input, { pan: (dx, dy) => pans.push([dx, dy]), zoom() {}, locked: () => false });
  b.layer = attachTokens2d(b.table);
  b.connect(snapshot({ ...(o.gm ? { you: { role: 'gm', name: 'Ведущий' } } : {}), chars, tokens, ...(o.extra ?? {}) }));
  // a player with two characters is asked whom he plays: he looks on, the lobby goes
  const lobby = document.querySelector('.lobby');
  // the lobby's card takes the focus on its next microtask
  await settle();
  if (lobby) {
    click(byText(lobby, 'button', 'Смотреть без персонажа'));
    dom.flush();
  }
  Object.assign(b, { top, pans, looks, view: () => view });
  b.key = (code, extra) => b.app.key(code, extra);
  b.moves = () => b.socket.requests('token:move');
  return b;
}

const mine = () => [sheet('rin', 'Рин'), sheet('kai', 'Кай')];
const two = () => [token('t-rin', 'rin', { p: [3.75, 0, 3.75] }), token('t-kai', 'kai', { p: [9.75, 0, 3.75] })];

beforeEach(() => dom.reset());

test('Tab on the map chooses the own figurines one after another and lets the focus go after the last', async () => {
  const b = await setup([...two(), token('t-npc', 'npc', { p: [20, 0, 20] })], [...mine(), card('npc', 'Чужой')]);
  assert.equal(b.key('Tab'), false, 'the focus is not on the map: Tab is the browser\'s');
  b.top.focus();
  assert.equal(b.key('Tab'), true);
  assert.equal(b.table.store.selection(), 't-rin');
  assert.equal(b.key('Tab'), true);
  assert.equal(b.table.store.selection(), 't-kai');
  assert.match(b.app.hints.at(-1), /Кай/, 'its name is said, for a screen reader');
  assert.equal(b.key('Tab'), false, 'past the last one the focus goes on');
  assert.equal(b.table.store.selection(), 't-kai', 'and the last one stays chosen');
  assert.equal(b.key('Tab', { shift: true }), true);
  assert.equal(b.table.store.selection(), 't-rin');
});

test('the arrows carry the chosen figurine a cell at a time as the hand does; Enter puts it with one final move', async () => {
  const b = await setup(two(), mine());
  b.top.focus();
  b.key('Tab');
  assert.equal(b.key('ArrowRight'), true);
  assert.equal(b.layer.held(), 't-rin');
  assert.deepEqual(b.layer.landing('t-rin'), [5.25, 3.75]);
  b.key('ArrowRight');
  b.key('ArrowDown');
  assert.deepEqual(b.layer.landing('t-rin'), [6.75, 5.25]);
  assert.deepEqual(b.pans, [], 'the map stays: the arrows are the figurine\'s');
  await settle();
  const streamed = b.moves();
  assert.ok(streamed.length >= 1 && streamed.every((r) => !r.final), 'the cells go out as the hand streams them');
  assert.equal(b.key('Enter'), true);
  await settle();
  const finals = b.moves().filter((r) => r.final);
  assert.equal(finals.length, 1);
  assert.deepEqual([finals[0].p[0], finals[0].p[2]], [6.75, 5.25]);
  assert.equal(b.layer.held(), null);
  assert.equal(b.table.store.selection(), 't-rin');
});

test('Escape gives the figurine back to where it stood', async () => {
  const b = await setup(two(), mine());
  b.top.focus();
  b.key('Tab');
  b.key('ArrowLeft');
  b.key('ArrowUp');
  assert.equal(b.key('Escape'), true);
  await settle();
  assert.equal(b.layer.held(), null);
  const [last] = b.moves().slice(-1);
  assert.equal(last.final, true);
  assert.deepEqual([last.p[0], last.p[2]], [3.75, 3.75]);
  assert.equal(b.table.store.selection(), 't-rin', 'the next Escape lets it go');
});

test('at the edge of the map a step goes nowhere; near the edge of the screen the map slides after the figurine', async () => {
  const b = await setup([token('t-rin', 'rin', { p: [0.75, 0, 0.75] })], [sheet('rin', 'Рин')]);
  b.top.focus();
  b.key('Tab');
  assert.equal(b.key('ArrowLeft'), true);
  assert.equal(b.layer.held(), null, 'nothing taken: the step went nowhere');
  const before = b.view();
  b.key('ArrowRight');
  assert.notDeepEqual(b.view(), before, 'within 80 px of the edge: the map moved');
});

test('with no figurine chosen, or another\'s, the arrows move the map; an own one on pause says why and stays', async () => {
  const b = await setup([...two(), token('t-npc', 'npc', { p: [20, 0, 20] })], [...mine(), card('npc', 'Чужой')]);
  b.key('ArrowRight');
  assert.deepEqual(b.pans, [[90, 0]]);
  b.table.store.select('t-npc');
  b.key('ArrowDown');
  assert.deepEqual(b.pans.at(-1), [0, 90]);
  assert.equal(b.layer.held(), null);
  b.socket.fire('settings', { camLock: false, lockSheets: false, grid: true, paused: true });
  b.table.store.select('t-rin');
  assert.equal(b.key('ArrowRight'), true);
  assert.equal(b.layer.held(), null);
  assert.match(b.app.hints.at(-1) ?? '', /пауз/);
  assert.equal(b.pans.length, 2);
});

test('the arrows wait while the focus is in a window or the side panel', async () => {
  const b = await setup(two(), mine());
  b.table.store.select('t-rin');
  const dock = document.createElement('section');
  dock.className = 'sh-dock';
  const field = document.createElement('button');
  dock.appendChild(field);
  document.body.appendChild(dock);
  field.focus();
  assert.equal(b.key('ArrowRight'), false);
  assert.equal(b.layer.held(), null);
  assert.deepEqual(b.pans, []);
});

test('the GM leads any figurine he may move', async () => {
  const b = await setup(two(), mine(), { gm: true });
  b.top.focus();
  b.key('Tab');
  assert.equal(b.table.store.selection(), 't-rin');
  b.key('ArrowDown');
  b.key('Enter');
  await settle();
  assert.equal(b.moves().filter((r) => r.final).length, 1);
});

test('a hidden page gives back the figurine the keys lead, as it does a hand\'s', async (t) => {
  const b = await setup(two(), mine());
  b.top.focus();
  b.key('Tab');
  b.key('ArrowRight');
  assert.equal(b.layer.held(), 't-rin');
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  t.after(() => delete document.visibilityState);
  document.dispatchEvent(new FakeEvent('visibilitychange'));
  await settle();
  assert.equal(b.layer.held(), null);
  const [last] = b.moves().slice(-1);
  assert.equal(last.final, true);
  assert.deepEqual([last.p[0], last.p[2]], [3.75, 3.75]);
});

test('Escape leaves the figurine where the GM put it while the keys led it', async () => {
  const b = await setup(two(), mine());
  b.top.focus();
  b.key('Tab');
  b.key('ArrowRight');
  await settle();
  b.socket.fire('token:move', { id: 't-rin', p: [30.75, 0, 30.75], ry: 0, final: true });
  assert.equal(b.layer.held(), 't-rin');
  assert.equal(b.key('Escape'), true);
  await settle();
  assert.deepEqual(b.table.store.token('t-rin').p, [30.75, 0, 30.75]);
  assert.deepEqual(b.moves().filter((r) => r.final).map((r) => r.p), [[30.75, 0, 30.75]], 'said again: a step may have crossed his move on the wire');
});
