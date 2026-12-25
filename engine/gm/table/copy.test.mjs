// Copies of figurines (copy.ts): Ctrl+C and Ctrl+V on any layout, the fields and a marked text left to the browser, the
// rows of the menu, who cannot be copied; one request per press.

import { dom, byText, click, FakeEvent, text } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { render } = await import('lit-html');
const { gmFigurineRows } = await import('./card-gm.ts');
const { createFigureGroup } = await import('./figure-group.ts');
const { setPlacer } = await import('./place.ts');
const { mountCopies } = await import('./copy.ts');

/** The stand-in window hears nothing by itself. */
const heard = [];
window.addEventListener = (type, fn) => void (type === 'keydown' && heard.push(fn));
window.removeEventListener = (_type, fn) => void (heard.includes(fn) && heard.splice(heard.indexOf(fn), 1));

const CHARS = [gm('wolf', 'Волк', { unique: false }), gm('chief', 'Вожак'), gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' })];
const TOKENS = [
  token('w1', 'wolf', { label: 'Волк 1', p: [3, 0, 3], ry: 1 }), token('w2', 'wolf', { label: 'Волк 2', p: [4.5, 0, 3], hidden: true }),
  token('c1', 'chief', { p: [9, 0, 3] }), token('r1', 'rin'),
];

const offs = [];
beforeEach(() => {
  for (const off of offs.splice(0)) off();
  dom.reset();
});

function open(under = (req) => (void req.commit(req.figures.map((f) => [20 + f.at[0], 0, 10 + f.at[2]])), true)) {
  const b = tableBench({ role: 'gm', name: '' });
  b.app.ctx.input.dragging = () => false;
  b.app.ctx.input.mode = () => null;
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  const group = createFigureGroup(b.table, () => {});
  const placed = [];
  setPlacer(b.table, (req) => placed.push(req));
  offs.push(mountCopies(b.table, under));
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: CHARS, tokens: TOKENS }));
  b.socket.answer('encounter:place', (req) => ({ ok: true, ids: req.figures.map((_, i) => `n${i}`), left: [] }));
  const press = async (code, o = {}, target = document.body) => {
    const e = new FakeEvent('keydown', { bubbles: true, cancelable: true, code, key: 'с', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...o });
    e.target = target;
    for (const fn of [...heard]) fn(e);
    await settle();
    return e.defaultPrevented;
  };
  const menu = (id) => {
    const host = document.createElement('div');
    render(b.table.slots.figurineRows(id, { at: host, close() {}, redraw() {} }), host);
    return host;
  };
  return { ...b, group, placed, press, menu, asked: () => b.socket.requests('encounter:place') };
}

test('Ctrl+C and Ctrl+V: a copy of the group in one request, each hidden as the one it was made of', async () => {
  const b = open();
  assert.equal(await b.press('KeyV'), false, 'nothing is kept yet');
  assert.equal(await b.press('KeyC'), false, 'nobody is chosen: the browser’s own');
  b.group.add(['w1', 'w2', 'r1']);
  assert.equal(await b.press('KeyC'), true);
  assert.match(b.app.hints.at(-1), /Скопировано: 2 фигурки.*Без персонажей игроков, призванных и повторов: 1/);
  assert.equal(await b.press('KeyV', { key: 'м' }), true);
  assert.deepEqual(b.asked(), [{ figures: [
    { char: 'wolf', ry: 1, label: null, hidden: false, p: [20, 0, 10] }, { char: 'wolf', ry: 0, label: null, hidden: true, p: [21.5, 0, 10] },
  ] }]);
  assert.equal(b.toasts.at(-1), 'Копий на сцене: 2.');
  await b.press('KeyV', { repeat: true });
  assert.equal(b.asked().length, 1, 'a key held down is one press');
});

test('a copy hangs as high as the one it was made of', async () => {
  const b = open();
  b.store.patchToken('w1', { height: 30 });
  b.group.add(['w1', 'w2']);
  await b.press('KeyC');
  await b.press('KeyV');
  assert.deepEqual(b.asked()[0].figures.map((f) => f.height), [30, undefined]);
});

test('a field, a window over the page and a marked text keep the browser’s copy and paste', async () => {
  const b = open();
  b.table.store.select('w1');
  const field = document.createElement('input');
  document.body.append(field);
  assert.equal(await b.press('KeyC', {}, field), false);
  const was = window.getSelection;
  window.getSelection = () => 'урон 5';
  assert.equal(await b.press('KeyC'), false);
  window.getSelection = was;
  assert.equal(await b.press('KeyC'), true);
  assert.equal(await b.press('KeyV', {}, field), false);
  const modal = document.createElement('div');
  modal.setAttribute('aria-modal', 'true');
  document.body.append(modal);
  assert.equal(await b.press('KeyV'), false);
  assert.equal(b.asked().length, 0);
});

test('one of a kind and a player’s character: told why there is no copy', async () => {
  const b = open();
  b.table.store.select('r1');
  await b.press('KeyC');
  assert.match(b.toasts.at(-1), /Копировать некого/);
  b.table.store.select('c1');
  await b.press('KeyC');
  assert.match(b.toasts.at(-1), /^Вожак: второй такой фигурки не бывает.*«Шаблон»/);
  assert.equal(await b.press('KeyV'), false, 'nothing was kept');
  assert.equal(b.asked().length, 0);
});

test('the rows of the menu; without the mouse over the map the place is asked by a click', async () => {
  const b = open(() => false);
  assert.equal(byText(b.menu('w1'), 'button', 'Вставить копию…'), null);
  click(byText(b.menu('w1'), 'button', 'Копировать'));
  assert.equal(text(b.menu('w2')).includes('Вставить копию…'), true);
  click(byText(b.menu('w2'), 'button', 'Вставить копию…'));
  assert.deepEqual([b.placed.length, b.placed[0].title, b.placed[0].figures.length], [1, 'Волк', 1]);
  await b.press('KeyV');
  assert.equal(b.placed.length, 2);
  b.group.add(['w1', 'w2']);
  assert.equal((text(b.menu('w1')).match(/Копировать/g) ?? []).length, 1, 'the group’s menu has it once');
});
