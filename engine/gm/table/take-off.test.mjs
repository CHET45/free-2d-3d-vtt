// Delete (take-off.ts): the chosen figurines leave the scene in one step of Ctrl+Z, the line names them, and where the key
// keeps still.

import { dom } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { createFigureGroup } = await import('./figure-group.ts');
const { bindTakeOff } = await import('./take-off.ts');

beforeEach(() => dom.reset());

function open() {
  const b = tableBench({ role: 'gm', name: '' });
  const group = createFigureGroup(b.table, () => {});
  b.app.ctx.input.dragging = () => false;
  bindTakeOff(b.table);
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('wolf', 'Волк', { unique: false })],
    tokens: [token('w1', 'wolf', { label: 'Волк 1' }), token('w2', 'wolf', { label: 'Волк 2' })] }));
  b.socket.answer('token:remove', () => ({ ok: true }));
  const press = async (o) => {
    const used = b.app.key('Delete', o);
    await settle();
    return used;
  };
  return { ...b, group, press, asked: () => b.socket.requests('token:remove') };
}

test('Delete takes the chosen figurine off, or the whole group in one request, and tells how to bring it back', async () => {
  const b = open();
  assert.equal(await b.press(), false, 'nobody is chosen');
  b.table.store.select('w1');
  assert.equal(await b.press(), true);
  assert.equal(b.asked().length, 1);
  assert.match(b.toasts.at(-1), /^Со сцены убрано: Волк 1\. Вернуть можно .*Ctrl\+Z/);
  b.group.add(['w1', 'w2']);
  await b.press();
  assert.equal(b.asked().length, 2);
  assert.deepEqual(b.asked()[1].ids, ['w1', 'w2']);
  assert.match(b.toasts.at(-1), /2 фигурки/);
});

test('a figurine a second click took in hand on a scene is let go first', async () => {
  const b = open();
  b.table.store.select('w1');
  let left = null;
  b.app.ctx.input.mode = () => 'move-token';
  b.app.ctx.input.leave = (id) => { left = id; };
  assert.equal(await b.press(), true);
  assert.equal(left, 'move-token');
  assert.equal(b.asked().length, 1);
});

test('it rests while held, under a window, a tool or in the clean scene, and says when the server refused', async () => {
  const b = open();
  b.table.store.select('w1');
  assert.equal(await b.press({ repeat: true }), false);
  assert.equal(await b.press({ handled: true }), false);
  b.app.ctx.input.mode = () => ({ id: 'ruler' });
  assert.equal(await b.press(), false);
  b.app.ctx.input.mode = () => null;
  b.app.ctx.input.dragging = () => true;
  assert.equal(await b.press(), false);
  b.app.ctx.input.dragging = () => false;
  const { shell } = b.app.ctx.ui;
  shell.setClean(true);
  assert.equal(await b.press(), false);
  shell.setClean(false);
  const catalog = document.createElement('section');
  catalog.className = 'ab-catalog';
  document.body.appendChild(catalog);
  assert.equal(await b.press(), false);
  catalog.remove();
  assert.equal(b.asked().length, 0);
  b.socket.answer('token:remove', () => ({ ok: false, code: 'not-found' }));
  await b.press();
  assert.match(b.toasts.at(-1), /^Не получилось: /);
});
