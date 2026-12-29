// «Вернуть вещь» at a line of the GM's journal, on the stand-in document: what is sent, what the line says after, and why the
// button is still there.

import { byText, click, dom, text } from '../../table/ui/fake-html.mjs';
import { settle, snapshot, tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountGiftBack } = await import('./gift-back.ts');

beforeEach(() => dom.reset());

const line = (id, back) => ({ id, at: 1, kind: 'say', by: 'Аня', role: 'player', to: 'player', names: ['Мио'], text: 'x', give: { what: 'got', char: 'Гром', item: 'Верёвка', qty: 2, ...(back ? { back } : {}) } });

async function open(journal, role = 'gm') {
  const b = tableBench(role === 'gm' ? { role, name: '' } : {});
  if (role === 'gm') mountGiftBack(b.table);
  b.connect(snapshot({ you: { role, name: role === 'gm' ? '' : 'Аня' } }));
  b.socket.fire('journal:history', journal);
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  await settle();
  const row = (i = 0) => dom.document.querySelectorAll('.jr .msg')[i];
  const press = async () => {
    click(byText(row(), 'button', 'Вернуть вещь'));
    await settle();
    dom.flush();
  };
  return { b, row, press };
}

test('one press sends it back; the server’s line says so and has no button more', async () => {
  const o = await open([line('j-1', 'can'), line('j-2')]);
  assert.equal(byText(o.row(1), 'button', 'Вернуть вещь'), null, 'the GM’s own gift goes back by Ctrl+Z');
  o.b.socket.answer('item:back', () => ({ ok: true, done: true, left: [{ why: 'less', who: 'Гром' }] }));
  await o.press();
  assert.deepEqual(o.b.socket.requests('item:back').map((r) => r.id), ['j-1']);
  assert.match(o.b.toasts.at(-1), /Вещь возвращена\. Вернулась только часть/);
  o.b.socket.fire('journal:line', line('j-1', 'done'));
  dom.flush();
  assert.equal(byText(o.row(), 'button', 'Вернуть вещь'), null);
  assert.match(text(o.row()), /вещь возвращена/);
});

test('no room at the one who gave it: the button stays and the line says why, till the next press', async () => {
  const o = await open([line('j-1', 'can')]);
  o.b.socket.answer('item:back', () => ({ ok: true, done: false, left: [{ why: 'bag', who: 'Рин' }] }));
  await o.press();
  assert.match(text(o.row()), /На листе персонажа Рин нет места/);
  assert.notEqual(byText(o.row(), 'button', 'Вернуть вещь'), null);
  o.b.socket.answer('item:back', () => ({ ok: true, done: true, left: [] }));
  await o.press();
  assert.doesNotMatch(text(o.row()), /нет места/);
});

test('a player’s journal has no such button', async () => {
  const o = await open([line('j-1')], 'player');
  assert.equal(byText(o.row(), 'button', 'Вернуть вещь'), null);
});
