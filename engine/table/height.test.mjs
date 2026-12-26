// The row «Высота…» of a figurine's menu: who gets it, and what it sends.

import { byText, click, dom, FakeEvent, type } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { render } from 'lit-html';

const { card, settle, sheet, snapshot, tableBench, token } = await import('./ui/bench.mjs');
const { mountHeight } = await import('./height.ts');

beforeEach(() => dom.reset());

test('a player sets the height of his own figurine from its menu, and has no such row for another', async () => {
  const b = tableBench();
  mountHeight(b.table);
  b.connect(snapshot({ chars: [sheet('rin', 'Рин'), card('wolf', 'Волк')], tokens: [token('t-rin', 'rin', { height: 30 }), token('w1', 'wolf')] }));
  b.socket.answer('token:patch', () => ({ ok: true, rev: 2 }));
  const host = document.createElement('div');
  document.body.append(host);
  const menu = (id) => render(b.table.slots.figurineRows(id, { at: host, close() {}, redraw() {} }), host);
  menu('w1');
  assert.equal(byText(host, 'button', 'Высота…'), null);
  menu('t-rin');
  click(byText(host, 'button', 'Высота…'));
  const form = document.body.querySelector('.cond-pop');
  const box = form.querySelector('.inp');
  assert.equal(box.value, '30');
  assert.ok(document.activeElement === box, 'a number typed at once goes into the field');
  type(box, '60');
  form.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
  await new Promise((done) => setTimeout(done, 200));
  await settle();
  assert.deepEqual(b.socket.requests('token:patch').map(({ id, height }) => [id, height]), [['t-rin', 60]]);
});
