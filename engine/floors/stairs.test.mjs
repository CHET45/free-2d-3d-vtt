// «Подняться» and «Спуститься» on the bench: the real table and store on a fake socket.

import { click, dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, snapshot, tableBench, token, gm: gmChar, sheet } = await import('../table/ui/bench.mjs');
const { createFloors } = await import('./core.ts');
const { mountStairs } = await import('./stairs.ts');

const UP = { id: 'up', name: 'Чердак', y: 3, image: '/up', picture: { w: 1, h: 1 } };

function setup(role, { down, up, tokens, hidden, chars }) {
  const b = tableBench({ role, name: role === 'gm' ? 'Ведущий' : 'Аня' });
  const floors = createFloors({ places: down, image: '' });
  floors.take({ ground: 'Зал', floors: [{ ...UP, places: up }] });
  b.floors = floors;
  mountStairs(b.table, { floors, hidden, look: (p) => { b.looked = p; } }, [(fn) => { b.again = fn; }]);
  b.connect(snapshot({ you: { role, name: role === 'gm' ? 'Ведущий' : 'Аня' }, chars, tokens }));
  b.buttons = () => [...b.table.ctx.ui.shell.hud.above.querySelectorAll('.stairs-go')];
  return b;
}

const words = (el) => [...el.children].slice(-2).map(text).map((x) => x.trim()).join(' ');

beforeEach(() => dom.reset());

test('the GM: the stairs beside the selected figurine, the nearest first; his screen goes along', async () => {
  const b = setup('gm', {
    down: [{ id: 'far', name: 'Винтовая', note: '', at: [3, 0], to: { floor: 'up', at: [3, 0] } }, { id: 'near', name: 'Лестница', note: '', at: [1, 0], to: { floor: 'up', at: [1, 0] } }, { id: 'hall', name: 'Зал', note: '', at: [0, 0] }],
    up: [{ id: 'back', name: 'Лестница', note: '', at: [1, 0], to: { floor: null, at: [1, 0] } }],
    chars: [gmChar('gob', 'Гоблин')], tokens: [token('g0', 'gob', { p: [0, 0, 0], ry: 0 })],
  });
  assert.equal(b.buttons().length, 0, 'nobody is selected');
  b.store.select('g0');
  assert.deepEqual(b.buttons().map(words), ['Подняться Лестница', 'Подняться Винтовая']);
  b.socket.answer('stairs:go', () => ({ ok: true, p: [1, 3, 0] }));
  click(b.buttons()[0]);
  await settle();
  assert.deepEqual(b.socket.requests('stairs:go').map(({ place, token: id }) => [place, id]), [['near', 'g0']]);
  assert.deepEqual([b.floors.at(), b.looked], [1, [1, 3, 0]]);
  assert.equal(b.buttons().length, 0, 'the figurine is on another floor than the screen');
});

test('a player: his own figurine near by, on the floor on the screen, and not past what hides them', async () => {
  let walled = false;
  const b = setup('player', {
    down: [{ id: 'steps', name: 'Лестница', note: '', at: [2, 0], stairs: 'up' }], up: [{ id: 'back', name: 'Люк', note: '', at: [2, 0], stairs: 'down' }],
    chars: [sheet('rin', 'Рин')], tokens: [token('t', 'rin', { p: [6, 0, 0], ry: 0 })], hidden: () => walled,
  });
  assert.equal(b.buttons().length, 0, 'four metres off');
  b.socket.fire('token:move', { id: 't', p: [4, 0, 0], ry: 0, final: true });
  assert.deepEqual(b.buttons().map(words), ['Подняться Лестница']);
  walled = true;
  b.again();
  assert.equal(b.buttons().length, 0);
  walled = false;
  b.again();
  b.socket.answer('stairs:go', () => ({ ok: false, code: 'range', msg: 'Подойдите к лестнице ближе.' }));
  click(b.buttons()[0]);
  await settle();
  assert.match(b.app.hints.join(), /ближе/);
  b.socket.fire('token:move', { id: 't', p: [4, 3, 0], ry: 0, final: true });
  assert.equal(b.buttons().length, 0);
  b.floors.show(1);
  assert.deepEqual(b.buttons().map(words), ['Спуститься Люк']);
});
