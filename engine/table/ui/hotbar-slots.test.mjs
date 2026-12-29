// The ability cells of the bottom panel (the approved mockup's `#hot`), the detail card by
// right click or Alt+digit (`#detail`), «+N» and its list, the dashed empty cells, the digit keys and the
// aim row over the panel (flow P5; contract sections 4.2 and 4.6, amendment 94; interface v2
// Task 6). The aim controller is a stand-in the test drives.

import { dom, FakeEvent, byText, click, text } from './fake-html.mjs';
import { gm, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

beforeEach(() => dom.reset());

const COARSE = '(pointer: coarse)';
const lane = (b) => b.hud.querySelector('.hotbar-wrap');
const grid = (b) => lane(b).querySelector('.hot');
const cellsOf = (b) => grid(b).children;
/** The cells that hold an ability (or the GM's «?» for an id without one): neither empty nor «+N». */
const slots = (b) => cellsOf(b).filter((c) => !c.classList.contains('e') && !c.classList.contains('more'));
const empties = (b) => cellsOf(b).filter((c) => c.classList.contains('e'));
const more = (b) => grid(b).querySelector('.more');
const strip = (b) => b.hud.querySelector('.aim-strip');
const popBox = (b) => b.hud.querySelector('.sh-pop');
const card = (b) => (popBox(b).hidden ? null : popBox(b).querySelector('.detail'));
/** A greyed cell: aria-disabled with the class `off`, never the attribute `disabled`, so its card still opens. */
const greyed = (el) => {
  const on = el.getAttribute('aria-disabled') === 'true';
  assert.equal(el.classList.contains('off'), on, 'the class follows aria-disabled');
  assert.equal(el.disabled, false, 'a greyed cell is not disabled: right click must reach it');
  return on;
};
const rightClick = (el) => {
  const e = new FakeEvent('contextmenu', { bubbles: true });
  el.dispatchEvent(e);
  dom.flush();
  return e;
};

const ability = (id, name, extra = {}) => ({
  view: 'public', rev: 1, id, name, icon: { glyph: '◎', color: '#3a86c8' }, description: '', cost: '',
  range: null, target: { kind: 'self' }, ...extra,
});
const BLUE = ability('blue', 'Синий', { cost: '2 ПЭ, действие', range: 60, target: { kind: 'point' }, description: 'Тянет всё к точке.' });
const FIST = ability('fist', 'Расходящийся кулак', { icon: { glyph: '✊', color: '#e04040' } });

/** A stand-in for the controller of the abilities: records the calls, and the test sets what state() answers. */
function fakeAim() {
  const listeners = new Set();
  const aim = {
    calls: [],
    current: null,
    start: (token, id) => aim.calls.push(['start', token, id]),
    cancel: () => aim.calls.push(['cancel']),
    confirm: () => aim.calls.push(['confirm']),
    state: () => aim.current,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    set(state) {
      aim.current = state;
      for (const fn of [...listeners]) fn();
      dom.flush();
    },
    listeners,
  };
  return aim;
}

function playing({ abilities = ['blue', 'fist'], views = [BLUE, FIST], withAim = true, own = {} } = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  const aim = fakeAim();
  if (withAim) b.table.slots.aim = aim;
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий', { abilities, ...own })], tokens: [token('t1', 'yuli')], abilities: views }));
  return { b, aim };
}

const many = (n) => Array.from({ length: n }, (_, i) => ability(`a${i}`, `Приём ${i}`, { cost: i === 6 ? '1 ПЭ' : '' }));

// ── the grid ────────────────────────────────────────────────────────────────

test('the grid follows the panel: two rows of six are twelve cells, a row of eight is eight', () => {
  const { b } = playing();
  b.app.ctx.ui.shell.grid.set(2, 6);
  dom.flush();
  assert.equal(cellsOf(b).length, 12);
  b.app.ctx.ui.shell.grid.set(1, 8);
  dom.flush();
  assert.equal(cellsOf(b).length, 8);
});

test('the cells are a grid of six: one per ability in the order of the sheet, then dashed empty ones', () => {
  const { b } = playing();
  assert.equal(grid(b).getAttribute('role'), 'toolbar');
  assert.equal(grid(b).getAttribute('aria-label'), 'Ячейки');
  // six columns: the panel's --cols, which the grid takes (the shell measures a cell off the grid, class sh-cells)
  assert.equal(b.app.ctx.ui.shell.hud.root.style.getPropertyValue('--cols'), '6');
  assert.equal(grid(b).getAttribute('style'), null);
  assert.ok(grid(b).classList.contains('sh-cells'));
  assert.equal(cellsOf(b).length, 6);
  assert.equal(slots(b).length, 2);
  assert.equal(empties(b).length, 4);
  assert.ok(cellsOf(b).every((c) => c.classList.contains('sl')));
});

test('a cell shows the glyph and its digit as its last child, in the corner', () => {
  const { b } = playing();
  const [first, second] = slots(b);
  assert.equal(text(first.querySelector('.sl-glyph')), '◎');
  const digit = first.lastElementChild ?? first.children.at(-1);
  assert.ok(digit.classList.contains('sl-key'), 'the digit is the last child and has the corner class');
  assert.equal(text(digit), '1');
  assert.equal(text(second.querySelector('.sl-key')), '2');
  assert.equal(text(second.querySelector('.sl-glyph')), '✊');
});

test('a cell is titled «имя · правый клик: подробно» and named with its key for a screen reader', () => {
  const { b } = playing();
  const [first, second] = slots(b);
  assert.equal(first.title, 'Синий · правый клик: подробно');
  // the glyph and the digit inside would otherwise be the button's name for a screen reader
  assert.equal(first.getAttribute('aria-label'), 'Синий — клавиша 1');
  assert.equal(second.title, 'Расходящийся кулак · правый клик: подробно');
});

test('a glyph of more than one letter is drawn smaller, as in the mockup', () => {
  const short = ability('ds', 'Двойной', { icon: { glyph: 'ДЗ', color: '#3a86c8' } });
  const { b } = playing({ abilities: ['ds', 'fist'], views: [short, FIST] });
  assert.ok(slots(b)[0].querySelector('.sl-glyph').classList.contains('t'));
  assert.equal(slots(b)[1].querySelector('.sl-glyph').classList.contains('t'), false, 'one emoji is one letter');
});

test('an ability with a drawn emblem shows its picture in the cell, the card and the aim row; the glyph stays without one', () => {
  const drawn = ability('drawn', 'Нарисованный', { icon: { glyph: '◎', color: '#3a86c8', frame: 'attack', svg: "<circle cx='32' cy='32' r='9'/>" } });
  const { b, aim } = playing({ abilities: ['drawn', 'fist'], views: [drawn, FIST] });
  const [first, second] = slots(b);
  const img = first.querySelector('img.sl-icon');
  assert.ok(img, 'the picture fills the cell');
  assert.ok(img.getAttribute('src').startsWith('data:image/svg+xml,'));
  assert.equal(img.getAttribute('alt'), '');
  assert.equal(first.querySelector('.sl-glyph'), null);
  assert.equal(second.querySelector('img'), null);
  assert.equal(text(second.querySelector('.sl-glyph')), '✊');
  rightClick(first);
  assert.ok(card(b).querySelector('.detail-name img.ab-icon'), 'the card names it with its picture');
  aim.set({ ability: 'drawn', token: 't1', hint: 'Выберите цель', ready: false, busy: false, choose: null });
  assert.ok(strip(b).querySelector('img.ab-icon'));
});

test('an empty cell is a dashed button with «+» that opens the picker for its position', () => {
  const { b } = playing();
  const [, second] = empties(b);
  assert.equal(text(second), '+');
  assert.equal(second.localName, 'button');
  assert.equal(second.title, 'Пустая ячейка: клик, чтобы положить');
  assert.equal(second.getAttribute('data-i'), '3');
  click(second);
  dom.flush();
  assert.ok(popBox(b).querySelector('.picker'), 'the picker opens over the cell');
  rightClick(second);
  assert.equal(card(b), null, 'an empty cell has no card');
});

test('more abilities than cells: the last cell is «+N»; its list has the rest as rows that use them', () => {
  const list = many(12);
  const { b, aim } = playing({ abilities: list.map((a) => a.id), views: list });
  assert.equal(cellsOf(b).length, 6, 'nothing is added sideways');
  assert.equal(slots(b).length, 5);
  assert.equal(empties(b).length, 0);
  assert.equal(text(more(b)), '+7');
  assert.equal(more(b).title, 'Ещё 7 действий');
  assert.equal(more(b).querySelector('.sl-key'), null);

  click(more(b));
  dom.flush();
  const rows = popBox(b).querySelectorAll('.more-row');
  assert.equal(popBox(b).hidden, false);
  assert.deepEqual(rows.map((r) => text(r.querySelector('.more-name'))), ['Приём 5', 'Приём 6', 'Приём 7', 'Приём 8', 'Приём 9', 'Приём 10', 'Приём 11']);
  assert.equal(text(rows[0].querySelector('.more-glyph')), '◎');
  assert.equal(text(rows[1].querySelector('.more-cost')), '1 ПЭ');
  click(rows[1]);
  assert.deepEqual(aim.calls, [['start', 't1', 'a6']]);
  assert.equal(popBox(b).hidden, true, 'the list closes when a row is used');

  click(more(b));
  click(more(b));
  assert.equal(popBox(b).hidden, true, '«+N» opens and closes its list');
});

test('a right click on a row of the «+N» list opens the card of that ability over «+N»', () => {
  const list = many(8);
  const { b, aim } = playing({ abilities: list.map((a) => a.id), views: list });
  click(more(b));
  dom.flush();
  const row = popBox(b).querySelectorAll('.more-row')[1];
  assert.equal(row.title, 'Приём 6 · правый клик: подробно');
  const e = rightClick(row);
  assert.equal(e.defaultPrevented, true);
  assert.equal(text(card(b).querySelector('.detail-name')), '◎ Приём 6');
  assert.equal(more(b).getAttribute('aria-expanded'), 'true', 'the card stands over «+N»');
  assert.deepEqual(aim.calls, []);
  click(byText(card(b), 'button', 'Применить'));
  assert.deepEqual(aim.calls, [['start', 't1', 'a6']]);
});

test('the digits 6 to 0 use the abilities behind «+N» too, and the list shows them', () => {
  const list = many(12);
  const { b, aim } = playing({ abilities: list.map((a) => a.id), views: list });
  assert.equal(b.app.key('Digit5'), true);
  assert.equal(b.app.key('Digit6'), true);
  assert.equal(b.app.key('Digit0'), true);
  assert.deepEqual(aim.calls, [['start', 't1', 'a4'], ['start', 't1', 'a5'], ['start', 't1', 'a9']]);
  click(more(b));
  dom.flush();
  assert.deepEqual(b.hud.querySelectorAll('.more-row').map((r) => text(r.querySelector('.more-key') ?? '')), ['6', '7', '8', '9', '0', '', '']);
  assert.equal(b.app.key('Alt+Digit7'), true);
  dom.flush();
  assert.match(text(card(b)), /Приём 6/);
});

// ── using a cell ───────────────────────────────────────────────────────────

test('without the aim controller the cells are switched off and say why; a filled slot turns them on', () => {
  const { b } = playing({ withAim: false });
  assert.equal(greyed(slots(b)[0]), true);
  assert.equal(slots(b)[0].title, 'Прицеливание ещё загружается · правый клик: подробно');
  assert.equal(b.app.key('Digit1'), false);
  click(slots(b)[0]);
  assert.deepEqual(b.app.hints, [], 'a press on it does nothing while the aiming loads');

  const aim = fakeAim();
  b.table.slots.aim = aim;
  b.table.refresh();
  dom.flush();
  assert.equal(greyed(slots(b)[0]), false);
  click(slots(b)[0]);
  assert.deepEqual(aim.calls, [['start', 't1', 'blue']]);
});

test('a cell click or its digit key starts aiming with the active caster; the panel never sends a cast', () => {
  const { b, aim } = playing();
  click(slots(b)[1]);
  assert.equal(b.app.key('Digit1'), true);
  assert.equal(b.app.key('Digit3'), false, 'no third ability');
  assert.deepEqual(aim.calls, [['start', 't1', 'fist'], ['start', 't1', 'blue']]);
  assert.equal(b.socket.requests('cast').length, 0);
  assert.ok(b.app.keys.some((k) => k.code === 'Digit0' && k.order === 0), 'the ten digit keys are bound at order 0');
});

test('a held digit key acts once: the repeats are taken but neither start nor cancel', () => {
  const { b, aim } = playing();
  assert.equal(b.app.key('Digit1'), true);
  aim.set({ token: 't1', ability: 'blue', ready: false, hint: 'Щёлкните по точке', busy: false });
  assert.equal(b.app.key('Digit1', { repeat: true }), true);
  assert.equal(b.app.key('Digit1', { repeat: true }), true);
  aim.set(null);
  assert.equal(b.app.key('Digit1', { repeat: true }), true);
  assert.equal(b.app.key('Digit3', { repeat: true }), false, 'no third ability');
  assert.deepEqual(aim.calls, [['start', 't1', 'blue']]);
});

test('an ability that asks first how much to spend: started by its digit, the first answer has the focus; Escape takes the question back', () => {
  const { b, aim } = playing();
  const picked = [];
  aim.start = () => aim.set({ token: 't1', ability: 'blue', ready: false, hint: 'Сколько потратить', busy: false, choose: { options: [1, 2], pick: (n) => picked.push(n) } });
  assert.equal(b.app.key('Digit1'), true);
  assert.equal(text(document.activeElement), '1');
  click(document.activeElement);
  assert.deepEqual(picked, [1]);
  assert.equal(b.app.key('Escape'), true);
  assert.deepEqual(aim.calls, [['cancel']]);
});

test('while aiming the cell is lit and the row over the panel shows glyph, name, hint and «Отмена»; the lit cell, its key and «Отмена» cancel', () => {
  const { b, aim } = playing();
  assert.equal(strip(b), null);
  aim.set({ token: 't1', ability: 'blue', ready: false, hint: 'Щёлкните по точке', busy: false });
  assert.ok(slots(b)[0].classList.contains('aimed'));
  assert.equal(slots(b)[0].getAttribute('aria-pressed'), 'true');
  assert.equal(slots(b)[1].classList.contains('aimed'), false);
  assert.equal(text(strip(b).querySelector('.aim-glyph')), '◎');
  assert.equal(text(strip(b).querySelector('.aim-name')), 'Синий');
  assert.equal(text(strip(b).querySelector('.aim-hint')), 'Щёлкните по точке');
  assert.equal(byText(strip(b), 'button', 'Применить'), null, 'no confirm button for a mouse');

  click(slots(b)[0]);
  b.app.key('Digit1');
  click(byText(strip(b), 'button', 'Отмена'));
  assert.deepEqual(aim.calls, [['cancel'], ['cancel'], ['cancel']]);

  click(slots(b)[1]);
  assert.deepEqual(aim.calls.at(-1), ['start', 't1', 'fist'], 'another cell switches the ability');

  aim.set(null);
  assert.equal(strip(b), null);
  assert.equal(slots(b)[0].classList.contains('aimed'), false);
});

test('the aim row stands in the region over the panel, never inside the panel, which keeps its cells', () => {
  const { b, aim } = playing();
  const before = cellsOf(b).length;
  aim.set({ token: 't1', ability: 'blue', ready: false, hint: 'Щёлкните по точке', busy: false });
  assert.equal(lane(b).querySelector('.aim-strip'), null);
  assert.ok(strip(b).closest('.sh-above'), 'the row is in the region above the panel');
  assert.equal(cellsOf(b).length, before);
});

test('an ability aimed from the «+N» list lights «+N»', () => {
  const list = many(8);
  const { b, aim } = playing({ abilities: list.map((a) => a.id), views: list });
  aim.set({ token: 't1', ability: 'a7', ready: false, hint: '', busy: false });
  assert.ok(more(b).classList.contains('aimed'));
});

test('while the cast is on its way the cell shows busy, and a second click on it neither cancels nor starts', () => {
  const { b, aim } = playing();
  aim.set({ token: 't1', ability: 'blue', ready: false, hint: 'Применяется…', busy: true });
  assert.ok(slots(b)[0].classList.contains('busy'));
  click(slots(b)[0]);
  b.app.key('Digit1');
  assert.deepEqual(aim.calls, []);
  assert.equal(text(strip(b).querySelector('.aim-hint')), 'Применяется…');
  assert.equal(byText(strip(b), 'button', 'Отмена').disabled, true);
});

test('on a touch screen the row has «Применить»: on when a target is set, off while the request is out', () => {
  dom.setMedia(COARSE, true);
  const { b, aim } = playing();
  aim.set({ token: 't1', ability: 'blue', ready: false, hint: 'Коснитесь точки', busy: false });
  const apply = () => byText(strip(b), 'button', 'Применить');
  assert.equal(apply().disabled, true);
  aim.set({ token: 't1', ability: 'blue', ready: true, hint: 'Коснитесь точки', busy: false });
  assert.equal(apply().disabled, false);
  click(apply());
  assert.deepEqual(aim.calls, [['confirm']]);
  aim.set({ token: 't1', ability: 'blue', ready: true, hint: 'Коснитесь точки', busy: true });
  assert.equal(apply().disabled, true);
});

test('an aim begun with a finger on a laptop with a touch screen has «Применить» too', () => {
  const { b, aim } = playing();
  aim.set({ token: 't1', ability: 'blue', ready: true, hint: 'Коснитесь точки', busy: false, touch: true });
  assert.ok(byText(strip(b), 'button', 'Применить'));
});

test('a finger held on a cell opens its card, carries no cell away and uses nothing', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.MouseEvent = FakeEvent;
  const { b, aim } = playing();
  const touch = (el, type, x) => el.dispatchEvent(new FakeEvent(type, {
    bubbles: true, pointerId: 1, pointerType: 'touch', button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 0,
  }));
  const [first, second] = slots(b);
  touch(first, 'pointerdown', 0);
  t.mock.timers.tick(500);
  dom.flush();
  assert.equal(text(card(b).querySelector('.detail-name')), '◎ Синий');
  touch(second, 'pointermove', 60);
  touch(second, 'pointerup', 60);
  click(first);
  dom.flush();
  assert.equal(b.socket.requests('char:set').length, 0);
  assert.deepEqual(aim.calls, []);
  assert.ok(card(b), 'the release leaves the card open');
});

test('an ability that asks for a save says so in the aim row and on its card, with the DC of the caster\'s sheet', () => {
  const views = [{ ...BLUE, roll: { damage: '8d6', save: { stat: 1, half: true } } }, FIST];
  const { b, aim } = playing({ views, own: { ceAbility: null } });
  aim.set({ token: 't1', ability: 'blue', ready: false, hint: 'Щёлкните по точке', busy: false });
  assert.equal(text(strip(b).querySelector('.aim-rolls')), '8d6 · спасбросок ЛОВ · при успехе половина', 'the sheet names no DC');
  aim.set({ token: 't1', ability: 'fist', ready: false, hint: 'Щёлкните по точке', busy: false });
  assert.equal(strip(b).querySelector('.aim-rolls'), null);

  const caster = playing({ views, own: { ceAbility: 3, calc: { ...sheet('yuli', 'Юлий').calc, ceDc: { value: 14, parts: [], override: null } } } });
  rightClick(slots(caster.b)[0]);
  assert.deepEqual(card(caster.b).querySelectorAll('.detail-chips .sh-chip').map(text), ['2 ПЭ, действие', '8d6 · спасбросок ЛОВ, Сл 14 · при успехе половина', 'Дальность: 18 м (60 фт)']);
});

// ── the detail card ─────────────────────────────────────────────────────────

test('no hover card any more: nothing has the class ability-pop', () => {
  const { b } = playing();
  slots(b)[0].dispatchEvent(new FakeEvent('mouseenter'));
  slots(b)[0].focus();
  dom.flush();
  assert.equal(document.body.querySelector('.ability-pop'), null);
  assert.equal(card(b), null);
});

test('a right click on a filled cell opens the detail card, 340 px wide, and keeps the browser\'s menu away', () => {
  const { b } = playing();
  const e = rightClick(slots(b)[0]);
  assert.equal(e.defaultPrevented, true);
  assert.equal(popBox(b).style.width, '340px');
  assert.equal(popBox(b).getAttribute('aria-label'), 'Синий');
  assert.equal(text(card(b).querySelector('.detail-name')), '◎ Синий');
  assert.deepEqual(card(b).querySelectorAll('.detail-chips .sh-chip').map(text), ['2 ПЭ, действие', 'Дальность: 18 м (60 фт)']);
  assert.equal(text(card(b).querySelector('.detail-desc')), 'Тянет всё к точке.');
  assert.ok(byText(card(b), 'button', 'Применить').classList.contains('pri'));

  click(card(b).querySelector('[aria-label="Закрыть"]'));
  assert.equal(card(b), null);
});

test('the card\'s chips: the cost, the target line, and the range only when the line does not say it', () => {
  const { b } = playing();
  b.table.slots.describeTarget = (a) => (a.id === 'blue' ? 'Точка, до 18 м (60 фт)' : 'На себя');
  rightClick(slots(b)[0]);
  assert.deepEqual(card(b).querySelectorAll('.detail-chips .sh-chip').map(text), ['2 ПЭ, действие', 'Точка, до 18 м (60 фт)']);
  rightClick(slots(b)[1]);
  assert.deepEqual(card(b).querySelectorAll('.detail-chips .sh-chip').map(text), ['На себя'], 'no cost chip without a cost');
  assert.equal(card(b).querySelector('.detail-desc'), null);
});

test('Alt with a digit opens the card of that cell and does not use it', () => {
  const { b, aim } = playing();
  assert.equal(b.app.key('Alt+Digit2'), true);
  dom.flush();
  assert.equal(text(card(b).querySelector('.detail-name')), '✊ Расходящийся кулак');
  assert.deepEqual(aim.calls, []);
  assert.equal(b.app.key('Alt+Digit3'), false, 'no third ability');
  assert.ok(b.app.keys.some((k) => k.code === 'Alt+Digit0'), 'Alt with each of the ten digits is bound');
});

test('«Применить» does what a click does: it starts the aim and closes the card', () => {
  const { b, aim } = playing();
  rightClick(slots(b)[0]);
  click(byText(card(b), 'button', 'Применить'));
  assert.deepEqual(aim.calls, [['start', 't1', 'blue']]);
  assert.equal(card(b), null);
});

test('a right click on an empty cell does nothing', () => {
  const { b } = playing();
  const e = rightClick(empties(b)[0]);
  assert.equal(card(b), null);
  assert.equal(e.defaultPrevented, false);
});

test('the card closes when its ability leaves the panel', () => {
  const { b } = playing();
  rightClick(slots(b)[1]);
  assert.ok(card(b));
  b.delta({ chars: [sheet('yuli', 'Юлий', { rev: 2, abilities: ['blue'] })] });
  dom.flush();
  assert.equal(card(b), null);
});

// ── the link and the aim ────────────────────────────────────────────────────

test('without the server the cells are off with «Нет связи с сервером», and the digits do nothing', () => {
  const { b, aim } = playing();
  b.drop();
  assert.equal(greyed(slots(b)[0]), true);
  assert.equal(slots(b)[0].title, 'Нет связи с сервером · правый клик: подробно');
  assert.equal(b.app.key('Digit1'), false);
  click(slots(b)[0]);
  assert.deepEqual(aim.calls.filter(([c]) => c === 'start'), []);
});

test('the aim ends when the caster leaves the scene or the link drops', () => {
  const { b, aim } = playing();
  aim.set({ token: 't1', ability: 'blue', ready: false, hint: '', busy: false });
  b.delta({ gone: { tokens: ['t1'] } });
  assert.deepEqual(aim.calls, [['cancel']]);

  const second = playing();
  second.aim.set({ token: 't1', ability: 'blue', ready: false, hint: '', busy: false });
  second.b.drop();
  assert.deepEqual(second.aim.calls, [['cancel']]);
});

test('the GM sees a greyed «?» for an id without an ability, and a corner dot with the mark of an ability not approved', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.table.slots.aim = fakeAim();
  const draft = { ...BLUE, view: 'gm', source: null, gmNotes: '', fx: { blocks: [] }, status: 'draft', remarks: [], effective: 'draft' };
  const changed = { ...FIST, view: 'gm', source: null, gmNotes: '', fx: { blocks: [] }, status: 'approved', remarks: [], effective: 'changed' };
  b.connect(snapshot({
    you: { role: 'gm', name: '' },
    chars: [gm('goblin', 'Гоблин', { abilities: ['blue', 'gone', 'fist'] })],
    tokens: [token('g1', 'goblin')],
    abilities: [draft, changed],
  }));
  b.store.select('g1');
  dom.flush();
  const [first, missing, third] = slots(b);
  assert.ok(first.classList.contains('draft'));
  assert.equal(first.querySelector('.sl-dot').title, 'черновик');
  assert.equal(text(first.querySelector('.sl-dot')), '', 'a dot, not a label over the glyph');
  assert.ok(first.children.at(-1).classList.contains('sl-key'), 'the digit stays the last child');
  assert.equal(greyed(missing), true);
  assert.ok(missing.classList.contains('missing'));
  assert.equal(text(missing.querySelector('.sl-glyph')), '?');
  assert.equal(missing.title, 'Способность недоступна · правый клик: подробно');
  assert.equal(text(missing.querySelector('.sl-key')), '2');
  assert.ok(third.classList.contains('draft'), 'changed after approval is not approved');
  assert.equal(third.querySelector('.sl-dot').title, 'изменено после проверки');
  rightClick(third);
  assert.equal(text(card(b).querySelector('.detail-mark')), 'изменено после проверки');
  rightClick(first);
  assert.equal(text(card(b).querySelector('.detail-mark')), 'черновик');
});

test('a player gets a greyed «?» for an ability the server did not send, with no mark; its card only takes it off', () => {
  const { b, aim } = playing({ abilities: ['blue', 'secret'], views: [BLUE] });
  const [blue, secret] = slots(b);
  assert.equal(grid(b).querySelector('.sl-dot'), null);
  assert.equal(text(secret.querySelector('.sl-glyph')), '?');
  click(secret);
  assert.deepEqual(aim.calls, [], 'a cell that names nothing casts nothing');
  assert.equal(b.toasts.at(-1), 'Способность недоступна', 'but says why');
  const told = b.toasts.length;
  assert.equal(b.app.key('Digit2'), true);
  assert.equal(b.toasts.length, told + 1, 'and its digit says the same');
  rightClick(secret);
  assert.equal(byText(card(b), 'button', 'Применить'), null);
  assert.ok(byText(card(b), 'button', 'Убрать с панели'));
  rightClick(blue);
  assert.equal(card(b).querySelector('.detail-mark'), null);
});

test('a controller taken out of the slot is let go, and the cells say the aiming is not there', () => {
  const { b, aim } = playing();
  assert.ok(aim.listeners.size > 0);
  b.table.slots.aim = undefined;
  b.table.refresh();
  dom.flush();
  assert.equal(aim.listeners.size, 0);
  assert.equal(slots(b)[0].title, 'Прицеливание ещё загружается · правый клик: подробно');
});

// ── who may act now ─────────────────────────────────────────────────────────

test('players act freely: in any round the cells stay on and a digit aims', () => {
  const { b, aim } = playing();
  b.delta({ turn: { round: 4 } });
  dom.flush();
  assert.ok(slots(b).every((s) => !greyed(s)));
  assert.equal(b.app.key('Digit1'), true);
  assert.equal(aim.calls.length, 1);
});

test('on a phone the aim has no row and no «Применить», and turning the page back brings the row', async () => {
  const { PHONE } = await import('../../shell/phone.ts');
  dom.setMedia(COARSE, true);
  dom.setMedia(PHONE, true);
  const { b, aim } = playing();
  aim.set({ token: 't1', ability: 'blue', ready: true, hint: 'Коснитесь точки', busy: false, touch: true });
  assert.equal(strip(b), null);
  dom.setMedia(PHONE, false);
  dom.flush();
  assert.ok(byText(strip(b), 'button', 'Применить'));
  dom.setMedia(PHONE, true);
  dom.flush();
  assert.equal(strip(b), null);
});

test('the card of a cell closes when the page becomes a phone: its cell and «Применить» are gone', async () => {
  const { PHONE } = await import('../../shell/phone.ts');
  const { b } = playing();
  rightClick(slots(b)[0]);
  assert.ok(card(b));
  dom.setMedia(PHONE, true);
  dom.flush();
  assert.equal(card(b), null);
});

test('under a finger a cell is titled by a long press: there is no right button', (t) => {
  const was = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = was; });
  globalThis.matchMedia = (query) => ({ matches: query === '(pointer: coarse)', media: query, addEventListener() {}, removeEventListener() {} });
  const { b } = playing();
  assert.equal(slots(b)[0].title, 'Синий · долгое касание: подробно');
});
