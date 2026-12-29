// «Заготовки встреч» of «Фигурки» (encounters.ts) in the real console on a fake socket: the chosen figurines kept under a
// name, put down through the place mode, shown, taken off, renamed, replaced, deleted and brought back.

import { dom, byText, click, FakeEvent, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { render } = await import('lit-html');
const { createConsole } = await import('../console.ts');
const { attachGmTable } = await import('./gm-table.ts');
const { createFigureGroup } = await import('./figure-group.ts');
const { setPlacer } = await import('./place.ts');

beforeEach(() => dom.reset());

const CHARS = [
  gm('wolf', 'Волк', { unique: false }), gm('chief', 'Вожак'), gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' }),
];
const TOKENS = [token('w1', 'wolf', { label: 'Волк 1' }), token('w2', 'wolf', { label: 'Волк 2' }), token('c1', 'chief'), token('r1', 'rin')];
const fig = (char, x = 0, extra = {}) => ({ char, at: [x, 0, 0], ry: 0, label: null, ...extra });
const pack = (extra = {}) => ({ id: 'pack', name: 'Стая', figures: [fig('wolf'), fig('wolf', 1.5), fig('chief', 3, { ry: 1, label: 'Седой' })], ...extra });

function open({ encounters, tokens = TOKENS, chars = CHARS } = {}) {
  const b = tableBench({ role: 'gm', name: '' });
  const shell = createConsole(b.app.ctx.ui.shell.dock, b.app.ctx);
  shell.addTab({ id: 'scene', label: 'Сцена' });
  attachGmTable(b.table, shell);
  const placed = [];
  setPlacer(b.table, (req) => placed.push(req));
  const group = createFigureGroup(b.table, () => {});
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' }, chars, tokens }), ...(encounters ? { encounters } : {}) });
  for (const event of ['encounter:set', 'token:remove']) b.socket.answer(event, () => ({ ok: true }));
  b.socket.answer('encounter:save', (req) => ({ ok: true, id: req.id ?? 'new', left: 0 }));
  const block = shell.panel.querySelector('.gm-encounters');
  const press = async (label, at = block) => {
    const button = byText(at, 'button', label);
    assert.ok(button, `no button ${label}`);
    click(button);
    await settle();
    dom.flush();
  };
  const submit = async (form) => {
    form.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    dom.flush();
  };
  const say = (e) => {
    b.socket.fire('encounter', e);
    dom.flush();
  };
  return { ...b, shell, group, placed, block, press, submit, say, row: () => block.querySelector('.gm-enc') };
}

test('the block is folded over the quick NPC, and an older server that keeps none leaves it empty', () => {
  const b = open();
  const page = b.shell.panel.querySelector('.gm-page[data-tab="tokens"]');
  const parts = [...page.children];
  assert.equal(parts.findIndex((p) => p.contains(b.block)) + 1, parts.findIndex((p) => p.classList.contains('gm-figs')));
  assert.equal(b.block.querySelectorAll('.gm-enc').length, 0);
  assert.equal(text(b.block.querySelector('summary')), 'Заготовки встреч');
});

test('the chosen figurines go to the server under a name; players’ characters are not counted', async () => {
  const b = open();
  const form = b.block.querySelector('form');
  assert.equal(form.querySelector('button').disabled, true, 'nobody is chosen');
  b.group.add(['w1', 'w2', 'c1', 'r1']);
  dom.flush();
  assert.equal(text(form.querySelector('button')), 'Сохранить выбранные (3)');
  await b.submit(form);
  assert.equal(form.querySelector('input').getAttribute('aria-invalid'), 'true', 'a name is needed');
  assert.deepEqual(b.socket.requests('encounter:save'), []);
  // in words too, and with the field in hand: a red border alone was taken for a button that does nothing
  assert.equal(text(b.block.querySelector('[role="alert"]')), 'Сначала назовите встречу: впишите название в поле «Название встречи».');
  assert.equal(document.activeElement, form.querySelector('input'));
  type(form.querySelector('input'), 'С');
  dom.flush();
  assert.equal(b.block.querySelector('[role="alert"]'), null, 'gone with the first letter');
  b.socket.answer('encounter:save', () => ({ ok: true, id: 'pack', left: 1 }));
  type(form.querySelector('input'), ' Стая у брода ');
  await b.submit(form);
  assert.deepEqual(b.socket.requests('encounter:save'), [{ name: 'Стая у брода', tokens: ['w1', 'w2', 'c1', 'r1'] }]);
  assert.equal(b.toasts.at(-1), '«Стая у брода»: сохранено, 3 фигурки. Не вошли персонажи игроков и повторы: 1.');
  assert.equal(form.querySelector('input').value, '');
});

test('one figurine selected alone can be kept too, and a name that is taken is not', async () => {
  const b = open({ encounters: [pack()] });
  b.store.select('c1');
  dom.flush();
  const form = b.block.querySelector('form');
  assert.equal(text(form.querySelector('button')), 'Сохранить выбранные (1)');
  type(form.querySelector('input'), 'стая');
  await b.submit(form);
  assert.deepEqual(b.socket.requests('encounter:save'), []);
  assert.match(b.toasts.at(-1), /«Стая» уже есть/);
});

test('«Поставить» gives the place mode everyone with his place, and the click sends them all; who cannot stand is told', async () => {
  const b = open({ encounters: [pack({ figures: [...pack().figures, fig('lost', 5)] })], tokens: [TOKENS[0]] });
  assert.match(text(b.row()), /4 фигурки: Волк ×2, Седой/);
  assert.match(text(b.row()), /Персонаж удалён, не встанет: 1 фигурка/);
  await b.press('Поставить', b.row());
  const [req] = b.placed;
  assert.equal(req.title, 'Стая');
  assert.deepEqual(req.figures.map((f) => f.at), [[0, 0, 0], [1.5, 0, 0], [3, 0, 0]]);
  b.socket.answer('encounter:place', () => ({ ok: true, ids: ['a', 'b', 'c'], left: [] }));
  await req.commit([[10, 0, 5], [11.5, 0, 5], [13, 0.2, 5]]);
  assert.deepEqual(b.socket.requests('encounter:place'), [{ id: 'pack', figures: [
    { char: 'wolf', ry: 0, label: null, p: [10, 0, 5] }, { char: 'wolf', ry: 0, label: null, p: [11.5, 0, 5] },
    { char: 'chief', ry: 1, label: 'Седой', p: [13, 0.2, 5] }] }]);
  assert.equal(b.toasts.at(-1), '«Стая»: на сцене 3 фигурки, игрокам не видно. Персонаж удалён: 1 фигурка.');
});

test('its row tells the names the GM gave by hand, whatever number the others have', () => {
  const said = (...figures) => text(open({ encounters: [pack({ figures })] }).row());
  assert.match(said(fig('wolf', 0, { label: 'Одноглазый' }), fig('wolf', 1), fig('wolf', 2, { label: 'Волк 7' }), fig('chief')), /4 фигурки: Волк ×2, Одноглазый, Вожак/);
  assert.match(said(fig('wolf', 0, { label: 'Одноглазый' }), fig('wolf', 1, { label: 'Пост 12' }), fig('wolf', 2, { label: 'Пост 12' })), /3 фигурки: Одноглазый, Пост 12 ×2/);
});

test('a unique one that stands already stays out, and with nobody left the mode does not start', async () => {
  const b = open({ encounters: [pack(), pack({ id: 'solo', name: 'Засада', figures: [fig('chief')] })] });
  const [solo, stack] = b.block.querySelectorAll('.gm-enc');
  await b.press('Поставить', stack);
  assert.equal(b.placed[0].count, 2, 'the wolves without the chief');
  await b.press('Поставить', solo);
  assert.equal(b.placed.length, 1);
  assert.equal(b.toasts.at(-1), 'Ставить некого. Уже на сцене: Вожак.');
});

test('«Сразу в порядок ходов» is a box of «⋯»: its row says so, and so does the word after the click', async () => {
  const b = open({ encounters: [pack()], tokens: [] });
  assert.doesNotMatch(text(b.row()), /порядок ходов/);
  await b.press('⋯', b.row());
  const box = () => b.row().querySelector('.gm-menu input[type="checkbox"]');
  assert.equal(box().checked, false);
  box().checked = true;
  box().dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(b.socket.requests('encounter:set').at(-1), { id: 'pack', turns: true });
  b.say({ id: 'pack', now: pack({ turns: true }) });
  assert.match(text(b.row()), /Сразу в порядок ходов/);
  await b.press('Поставить', b.row());
  b.socket.answer('encounter:place', () => ({ ok: true, ids: ['a', 'b', 'c'], left: [] }));
  await b.placed[0].commit([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  assert.equal(b.toasts.at(-1), '«Стая»: на сцене 3 фигурки, игрокам не видно. Все в порядке ходов, инициатива брошена.');
});

test('a refusal of the server is told in its own words', async () => {
  const b = open({ encounters: [pack()], tokens: [] });
  await b.press('Поставить', b.row());
  b.socket.answer('encounter:place', () => ({ ok: false, code: 'limit', msg: 'На сцене не больше 200 фигурок, свободно мест: 1.' }));
  await b.placed[0].commit([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  assert.equal(b.toasts.at(-1), 'На сцене не больше 200 фигурок, свободно мест: 1.');
});

test('its figurines on the scene are shown together and taken off together, the others stay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const mine = [token('a', 'wolf', { encounter: 'pack', hidden: true }), token('b', 'wolf', { encounter: 'pack' }), token('c', 'chief')];
  const b = open({ encounters: [pack()], tokens: mine });
  b.socket.answer('token:patch', () => ({ ok: true }));
  assert.match(text(b.row()), /На сцене: 2 фигурки, скрыто 1/);
  await b.press('Показать', b.row());
  t.mock.timers.tick(200);
  assert.deepEqual(b.socket.requests('token:patch').map((r) => r.id), ['a'], 'the hidden one alone');
  const off = b.row().querySelector('.two-step');
  click(off);
  await settle();
  assert.deepEqual(b.socket.requests('token:remove'), [], 'it asks once more');
  click(off);
  await settle();
  assert.deepEqual(b.socket.requests('token:remove'), [{ ids: ['a', 'b'] }]);
});

test('«⋯» renames, replaces by the chosen ones on the second press, and deletes; a deleted one is brought back', async () => {
  const b = open({ encounters: [pack()] });
  b.group.add(['w1', 'w2']);
  dom.flush();
  await b.press('⋯', b.row());
  type(b.row().querySelector('.gm-menu input'), 'Стая зимой');
  await b.submit(b.row().querySelector('.gm-menu form'));
  assert.deepEqual(b.socket.requests('encounter:set').at(-1), { id: 'pack', name: 'Стая зимой' });
  await b.press('⋯', b.row());
  const swap = b.row().querySelector('.gm-menu .two-step');
  assert.match(text(swap), /Заменить выбранными \(2\)/);
  click(swap);
  await settle();
  assert.deepEqual(b.socket.requests('encounter:save'), []);
  click(swap);
  await settle();
  dom.flush();
  assert.deepEqual(b.socket.requests('encounter:save'), [{ id: 'pack', tokens: ['w1', 'w2'] }]);
  await b.press('⋯', b.row());
  await b.press('Удалить заготовку', b.row());
  assert.deepEqual(b.socket.requests('encounter:set').at(-1), { id: 'pack', gone: true });
  b.say({ id: 'pack', now: pack({ gone: 5 }) });
  assert.equal(b.row(), null);
  assert.match(text(b.block), /Удалённые: 1/);
  await b.press('Вернуть');
  assert.deepEqual(b.socket.requests('encounter:set').at(-1), { id: 'pack', gone: false });
  b.say({ id: 'pack', now: pack() });
  assert.ok(b.row());
  b.say({ id: 'pack', now: null });
  assert.equal(b.row(), null);
});

test('a long list has a search; one just saved ends it', async () => {
  const b = open({ encounters: Array.from({ length: 12 }, (_, i) => pack({ id: `e${i}`, name: `Встреча ${i + 1}` })) });
  assert.equal(b.block.querySelectorAll('.gm-enc').length, 12);
  type(b.block.querySelector('input[type="search"]'), 'встреча 12');
  dom.flush();
  assert.equal(b.block.querySelectorAll('.gm-enc').length, 1);
  b.group.add(['w1', 'w2']);
  dom.flush();
  type(b.block.querySelector('form input'), 'Засада');
  b.block.querySelector('form').dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
  await settle();
  dom.flush();
  assert.equal(b.block.querySelector('input[type="search"]').value, '');
  assert.equal(b.block.querySelectorAll('.gm-enc').length, 12);
});

test('the menu of a group on the scene leads to the name', () => {
  const b = open();
  b.group.add(['w1', 'w2']);
  dom.flush();
  let closed = 0;
  const host = document.createElement('div');
  document.body.appendChild(host);
  render(b.table.slots.figurineRows('w1', { at: host, close: () => closed++, redraw() {} }), host);
  click(byText(host, 'button', 'Сохранить как заготовку…'));
  assert.equal(closed, 1);
  assert.equal(b.shell.current(), 'tokens');
  assert.equal(b.block.open, true);
  assert.equal(document.activeElement, b.block.querySelector('input'));
});
