// The menu of a spot of the map on the player's page: the mark, and his figurine put there while it is not on the scene.

import { click, dom, text } from './fake-html.mjs';
import { settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountMapMenu } = await import('./map-menu.ts');

beforeEach(() => dom.reset());

async function open(o = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  const marks = [];
  let layer;
  let order;
  b.app.ctx.input.dragging = () => b.dragging === true;
  b.app.ctx.input.layer = (h, at) => {
    [layer, order] = [h, at];
    return () => {};
  };
  mountMapMenu(b.table, {
    mark: { pick: (x, y) => (x > 500 ? null : [x / 10, 0, y / 10]), put: (p) => marks.push(p), allowed: () => true },
    floor: (x, y) => (o.noFloor ? null : [x / 10, 0, y / 10]),
    land: o.land ?? ((_c, [x, y, z]) => [x + 1, y, z]),
  });
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий', { owner: 'Аня' })], tokens: o.tokens ?? [], settings: o.settings }));
  b.socket.answer('token:add', () => ({ ok: true, ids: [] }));
  await settle();
  const rows = () => (b.app.ctx.ui.shell.pop.isOpen() ? b.app.ctx.ui.hud.querySelectorAll('.sh-pop button.sh-row') : []);
  return { ...b, b, marks, rows, layer: () => layer, order: () => order, row: (label) => rows().find((r) => text(r) === label) };
}

test('a player whose figurine is not on the scene puts it on the spot; one that stands there leaves the mark alone', async () => {
  const s = await open();
  assert.equal(s.table.slots.mapMenu(100, 50), true);
  assert.deepEqual(s.rows().map((r) => text(r)), ['Поставить сюда', 'Метка']);
  click(s.row('Поставить сюда'));
  await settle();
  assert.deepEqual(s.socket.requests('token:add').map((r) => [r.char, r.at]), [['yuli', [[11, 0, 5]]]]);
  s.table.slots.mapMenu(100, 50);
  click(s.row('Метка'));
  assert.deepEqual(s.marks, [[10, 0, 5]]);

  const on = await open({ tokens: [token('t1', 'yuli')] });
  on.table.slots.mapMenu(100, 50);
  assert.deepEqual(on.rows().map((r) => text(r)), ['Метка']);
});

test('no «Поставить сюда» where there is no floor, where the server puts by the entrance, and on a pause', async () => {
  for (const o of [{ noFloor: true }, { land: () => null }]) {
    const s = await open(o);
    s.table.slots.mapMenu(100, 50);
    assert.deepEqual(s.rows().map((r) => text(r)), ['Метка']);
  }
  const s = await open();
  s.socket.fire('settings', { ...s.store.settings(), paused: true });
  s.table.slots.mapMenu(100, 50);
  assert.deepEqual(s.rows().map((r) => text(r)), ['Метка']);
});

test('nothing opens off the map and over the clean scene', async () => {
  const s = await open();
  assert.equal(s.table.slots.mapMenu(600, 50), false);
  s.app.ctx.ui.shell.setClean?.(true);
  s.app.ctx.ui.shell.clean = () => true;
  assert.equal(s.table.slots.mapMenu(100, 50), false);
  assert.deepEqual(s.rows(), []);
});

test('a finger held on the map opens it after every other layer, but not while it holds a thing it may lead', async () => {
  const s = await open();
  assert.ok(s.order() < 0);
  s.b.dragging = true;
  assert.equal(s.layer().hold({ x: 100, y: 50 }), false);
  s.b.dragging = false;
  assert.equal(s.layer().hold({ x: 100, y: 50 }), true);
  assert.equal(s.rows().length, 2);
});
