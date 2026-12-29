// The kinds of cells of the bottom panel and how they are put there, taken off and moved (master plan F1; spec «Ячейки»;
// the approved mockup's #hot, #picker and #detail): a technique aims,
// an attack, a roll and a formula roll through table.rolls, a feature says «применено» and sends nothing; «+» opens the
// picker of everything not on the panel; a cell is put at the first empty one, or on a new row; «Убрать с панели»; a
// drag swaps two cells; what is put there is the character's bar and comes back with the next snapshot.

import { dom, FakeEvent, byText, click, text } from './fake-html.mjs';
import { LOOK, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { defaultCharacter } from '../../../shared/model.ts';
import { sheetCalc } from '../../../shared/sheet-calc.ts';
import { SHELL_KEY } from '../../shell/prefs.ts';

beforeEach(() => dom.reset());

const ability = (id, name, glyph) => ({
  view: 'public', rev: 1, id, name, icon: { glyph, color: '#3a86c8' }, description: 'Сгусток пламени.', cost: '2 ПЭ',
  range: null, target: { kind: 'self' },
});
const FIRE = ability('fire', 'Огненный шар', '火');

const grid = (b) => b.hud.querySelector('.hotbar-wrap .hot');
const cellAt = (b, i) => grid(b).querySelector(`.sl[data-i="${i}"]`);
const popBox = (b) => {
  const box = b.hud.querySelector('.sh-pop');
  return box && !box.hidden ? box : null;
};
const rightClick = (el) => {
  el.dispatchEvent(new FakeEvent('contextmenu', { bubbles: true }));
  dom.flush();
};
const fire = (el, type, init = {}) => el.dispatchEvent(new FakeEvent(type, { bubbles: true, button: 0, buttons: 1, clientX: 0, clientY: 0, ...init }));
/** The bars this page sent, newest last (the outbox sends after FLUSH_MS: the tests tick past it). */
const sentCells = (b) => b.socket.requests('char:patch').flatMap((r) => r.set.ops ?? []).filter((op) => op.op === 'cell');
/** No edit of the panel sends the whole bar: only changes of positions against what this page saw there. */
const noWholeBar = (b) => assert.equal(b.socket.requests('char:patch').flatMap((r) => r.set.ops ?? []).some((op) => op.op === 'set' && op.set.bar), false);

/** Илья's file: ЛОВ 14 and Скрытность with proficiency (+4), an attack, a feature, a gun with an attack. */
function ilyaFile(cells) {
  const c = defaultCharacter('yuli', 'pc', 'Илья', 'Аня', LOOK);
  c.stats = [12, 14, 12, 17, 16, 11];
  c.abilities = ['fire'];
  c.skills = { stealth: 1 };
  c.attacks = [{ id: 'blade', name: 'Созданный клинок', stat: 1, prof: true, hit: 0, damage: '1d8+3 руб.', range: '1,5 м', note: '', bonuses: [] }];
  c.features = [{ id: 'make', name: 'Созидание', source: 'class', when: 'action', text: 'Создаёт предмет.', counter: null, bonuses: [] }];
  c.records.inventory.items = [{
    id: 'gun', name: 'Пистолет', qty: 1, where: 'hands', worn: false, note: '', bonuses: [], ability: null, counter: null, by: '',
    attack: { name: 'Пистолет', stat: 1, prof: true, hit: 0, damage: '1d10+2', range: '15 м', note: '' },
  }];
  c.bar = { rows: 1, cols: 6, cells };
  return c;
}
function ilyaView(cells) {
  const c = ilyaFile(cells);
  const { gmNotes: _gm, ...rest } = c;
  return sheet('yuli', 'Илья', { ...rest, view: 'sheet', rev: 1, calc: sheetCalc(c, () => true) });
}

const ALL = [
  { kind: 'technique', id: 'fire' },
  { kind: 'roll', roll: 'skill.stealth' },
  { kind: 'attack', id: 'blade' },
  { kind: 'attack', id: 'gun' },
  { kind: 'feature', id: 'make' },
  { kind: 'formula', formula: '3d6', label: 'Огонь' },
];

function fakeAim() {
  const aim = {
    calls: [], current: null,
    start: (t, id) => aim.calls.push(['start', t, id]), cancel: () => aim.calls.push(['cancel']), confirm() {},
    state: () => aim.current, onChange: () => () => {},
  };
  return aim;
}

function playing(cells = ALL, settings = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  const aim = fakeAim();
  b.table.slots.aim = aim;
  b.connect(snapshot({ chars: [ilyaView(cells)], tokens: [token('t1', 'yuli')], abilities: [FIRE], settings }));
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 2 }));
  b.socket.answer('char:patch', () => ({ ok: true, rev: 2 }));
  return { b, aim };
}

test('each kind of cell shows its glyph: the technique\'s, the first letters of a roll, an attack, a feature, a formula', () => {
  const { b } = playing();
  const glyphs = [0, 1, 2, 3, 4, 5].map((i) => text(cellAt(b, i).querySelector('.sl-glyph')));
  assert.deepEqual(glyphs, ['火', 'Скрыт', 'Созда клино', 'Писто', 'Созид', 'Огонь']);
  assert.ok(cellAt(b, 1).querySelector('.sl-glyph').classList.contains('t'), 'a glyph of letters is drawn smaller');
  assert.equal(cellAt(b, 1).title, 'Скрытность · правый клик: подробно');
});

test('a technique aims; a roll, an attack and a formula roll for the character; Shift gives advantage', async () => {
  const { b, aim } = playing();
  click(cellAt(b, 0));
  assert.deepEqual(aim.calls, [['start', 't1', 'fire']]);
  click(cellAt(b, 1));
  click(cellAt(b, 2), { shiftKey: true });
  click(cellAt(b, 3));
  click(cellAt(b, 5));
  await settle();
  const sent = b.socket.requests('roll');
  assert.deepEqual(sent.map((r) => [r.formula, r.label, r.char]), [
    ['1d20+4', 'Скрытность', 'yuli'],
    ['2d20kh1+4', 'Созданный клинок', 'yuli'],
    ['1d20+4', 'Пистолет', 'yuli'],
    ['3d6', 'Огонь', 'yuli'],
  ]);
});

test('a feature says «применено» and sends nothing (the owner\'s rule)', async () => {
  const { b } = playing();
  click(cellAt(b, 4));
  await settle();
  assert.deepEqual(b.toasts, ['Созидание: применено. Счётчик меняете вы']);
  assert.equal(b.socket.sent.filter((m) => m.event !== 'hello').length, 0);
});

test('a digit uses its cell whatever its kind', async () => {
  const { b } = playing();
  assert.equal(b.app.key('Digit2'), true);
  await settle();
  assert.equal(b.socket.requests('roll')[0].label, 'Скрытность');
});

test('every cell stays on: players act freely', async () => {
  const { b, aim } = playing(ALL);
  for (const i of [0, 1, 2, 3, 4, 5]) assert.equal(cellAt(b, i).getAttribute('aria-disabled'), 'false', `cell ${i}`);
  click(cellAt(b, 0));
  assert.equal(aim.calls.length, 1);
  click(cellAt(b, 1));
  await settle();
  assert.equal(b.socket.requests('roll').length, 1);
});

test('the detail card of a roll, an attack and a feature names its numbers; «Убрать с панели» empties the cell', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { b } = playing();
  rightClick(cellAt(b, 1));
  const chips = () => popBox(b).querySelectorAll('.detail-chips .sh-chip').map(text);
  assert.deepEqual(chips(), ['d20 +4', 'навык']);
  rightClick(cellAt(b, 2));
  assert.deepEqual(chips(), ['попадание +4', 'атака', '1,5 м']);
  assert.equal(text(popBox(b).querySelector('.detail-desc')), 'Урон 1d8+3 руб.');
  rightClick(cellAt(b, 4));
  assert.deepEqual(chips(), ['класс', 'действие']);
  click(byText(popBox(b), 'button', 'Убрать с панели'));
  dom.flush();
  assert.equal(popBox(b), null);
  assert.ok(cellAt(b, 4).classList.contains('e'), 'the cell is empty at once');
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(sentCells(b), [{ op: 'cell', at: 4, cell: null, was: { kind: 'feature', id: 'make' } }]);
  noWholeBar(b);
});

test('the card of an attack rolls its damage too; its name is not begun twice', async () => {
  const { b } = playing();
  rightClick(cellAt(b, 2));
  assert.equal(text(popBox(b).querySelector('.detail-name')), 'Созданный клинок');
  assert.ok(byText(popBox(b), 'button', 'Бросить попадание'));
  click(byText(popBox(b), 'button', 'Бросить урон'));
  await settle();
  assert.deepEqual(b.socket.requests('roll').map((r) => [r.formula, r.label, r.char]), [['1d8+3', 'Созданный клинок, урон', 'yuli']]);
  rightClick(cellAt(b, 1));
  assert.equal(byText(popBox(b), 'button', 'Бросить урон'), null, 'a skill has none');
  assert.ok(byText(popBox(b), 'button', 'Применить'));
});

test('«+» opens the picker of everything not on the panel, in groups; a row is put in that very cell', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { b } = playing([{ kind: 'technique', id: 'fire' }]);
  click(cellAt(b, 3));
  dom.flush();
  const pick = popBox(b).querySelector('.picker');
  assert.ok(pick);
  assert.deepEqual(pick.querySelectorAll('h6').map(text), ['АТАКИ', 'ОСОБЕННОСТИ', 'БРОСКИ']);
  assert.equal(byText(pick, 'button', 'Огненный шар'), null, 'on the panel already');
  click(byText(pick, 'button', 'Скрытность'));
  dom.flush();
  assert.equal(popBox(b), null);
  assert.equal(text(cellAt(b, 3).querySelector('.sl-glyph')), 'Скрыт');
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(sentCells(b), [{ op: 'cell', at: 3, cell: { kind: 'roll', roll: 'skill.stealth' }, was: null }]);
  noWholeBar(b);
  assert.deepEqual(b.toasts, ['Скрытность: на панели, ячейка 4']);
});

test('with no empty cell, adding grows the panel by a row and puts the cell first in it; the rows are kept in the browser', async () => {
  const { b } = playing(ALL);
  assert.equal(b.table.bar.add('yuli', { kind: 'roll', roll: 'init' }), true);
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.grid.rows(), 2);
  assert.equal(text(cellAt(b, 6).querySelector('.sl-glyph')), 'Иниц');
  assert.equal(JSON.parse(localStorage.getItem(SHELL_KEY)).rows, 2);
  assert.equal(b.table.bar.add('yuli', { kind: 'roll', roll: 'init' }), false);
  assert.equal(b.toasts.at(-1), 'Инициатива: уже на панели');
});

test('a drag of a cell onto another swaps them; the click that ends it uses nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { b, aim } = playing();
  const from = cellAt(b, 0);
  const to = cellAt(b, 2);
  fire(from, 'pointerdown', { clientX: 10, clientY: 10 });
  fire(to, 'pointermove', { clientX: 90, clientY: 12 });
  assert.ok(to.classList.contains('over'), 'the cell under the pointer is marked');
  fire(to, 'pointerup', { clientX: 90, clientY: 12 });
  click(grid(b));
  dom.flush();
  assert.deepEqual(aim.calls, []);
  assert.equal(text(cellAt(b, 0).querySelector('.sl-glyph')), 'Созда клино');
  assert.equal(text(cellAt(b, 2).querySelector('.sl-glyph')), '火');
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(sentCells(b), [
    { op: 'cell', at: 0, cell: { kind: 'attack', id: 'blade' }, was: { kind: 'technique', id: 'fire' } },
    { op: 'cell', at: 2, cell: { kind: 'technique', id: 'fire' }, was: { kind: 'attack', id: 'blade' } },
  ]);
  noWholeBar(b);
});

/** Where each cell stands on the fake page: what document.elementFromPoint answers, as a browser does by position. */
function placeCells(b) {
  const cells = () => grid(b).querySelectorAll('.sl');
  document.elementFromPoint = (x, y) => (y >= 0 && y < 40 ? cells()[Math.floor(x / 40)] ?? null : document.body);
  return () => delete document.elementFromPoint;
}

test('a touch drag swaps too: the pointer stays captured by the first cell, the target is found by position', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { b, aim } = playing();
  const done = placeCells(b);
  try {
    const from = cellAt(b, 0);
    // every event of a captured touch pointer targets the cell it began on
    fire(from, 'pointerdown', { clientX: 10, clientY: 10, pointerType: 'touch' });
    fire(from, 'pointermove', { clientX: 90, clientY: 12, pointerType: 'touch' });
    assert.ok(cellAt(b, 2).classList.contains('over'), 'the cell under the finger is outlined');
    fire(from, 'pointerup', { clientX: 90, clientY: 12, pointerType: 'touch' });
    click(from);
    dom.flush();
    assert.deepEqual(aim.calls, [], 'the click that ends the drag uses nothing');
    assert.equal(text(cellAt(b, 0).querySelector('.sl-glyph')), 'Созда клино');
    assert.equal(text(cellAt(b, 2).querySelector('.sl-glyph')), '火');
    t.mock.timers.tick(150);
    await settle();
    assert.deepEqual(sentCells(b).map((op) => op.at), [0, 2]);
  } finally {
    done();
  }
});

test('a tap on a touch screen is a click: nothing is swallowed', () => {
  const { b, aim } = playing();
  const done = placeCells(b);
  try {
    const cell = cellAt(b, 0);
    fire(cell, 'pointerdown', { clientX: 10, clientY: 10, pointerType: 'touch' });
    fire(cell, 'pointerup', { clientX: 11, clientY: 10, pointerType: 'touch' });
    click(cell);
    assert.deepEqual(aim.calls, [['start', 't1', 'fire']]);
  } finally {
    done();
  }
});

test('a drag released off the panel moves nothing and the dimmed cell comes back', () => {
  const { b } = playing();
  const done = placeCells(b);
  try {
    const from = cellAt(b, 0);
    fire(from, 'pointerdown', { clientX: 10, clientY: 10 });
    fire(cellAt(b, 2), 'pointermove', { clientX: 90, clientY: 12 });
    assert.ok(from.classList.contains('dragging'));
    // released far above the panel: the event reaches the page, not the grid
    fire(document.body, 'pointerup', { clientX: 90, clientY: 400, buttons: 0 });
    assert.equal(from.classList.contains('dragging'), false);
    assert.equal(grid(b).querySelectorAll('.sl.over').length, 0);
    assert.equal(sentCells(b).length, 0);
  } finally {
    done();
  }
});

test('a press that hardly moves is a click, not a drag', () => {
  const { b, aim } = playing();
  fire(cellAt(b, 0), 'pointerdown', { clientX: 10, clientY: 10 });
  fire(cellAt(b, 0), 'pointermove', { clientX: 12, clientY: 11 });
  fire(cellAt(b, 0), 'pointerup', { clientX: 12, clientY: 11 });
  click(cellAt(b, 0));
  assert.deepEqual(aim.calls, [['start', 't1', 'fire']]);
  assert.equal(sentCells(b).length, 0);
});

test('the layout comes back with the snapshot after a reload: the server\'s bar is what the cells show', () => {
  const cells = [null, { kind: 'roll', roll: 'skill.stealth' }, { kind: 'attack', id: 'gun' }, null, { kind: 'feature', id: 'make' }];
  const { b } = playing(cells);
  assert.ok(cellAt(b, 0).classList.contains('e'));
  assert.equal(text(cellAt(b, 1).querySelector('.sl-glyph')), 'Скрыт');
  assert.equal(text(cellAt(b, 2).querySelector('.sl-glyph')), 'Писто');
  assert.ok(cellAt(b, 3).classList.contains('e'));
  assert.equal(text(cellAt(b, 4).querySelector('.sl-glyph')), 'Созид');
});

// ── from the sheet: ⊕ on a row, «на панель» on an attack and a technique (no drag from the sheet) ──

function openSheet(b) {
  b.table.openSheet({ char: 'yuli', token: 't1' });
  dom.flush();
  return b.hud.querySelector('.sheet [data-tab="main"]');
}
const row = (main, label) => main.querySelectorAll('.rr').find((x) => text(x).startsWith(label));

test('⊕ on a check, a save and a skill puts that roll on the panel and rolls nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { b } = playing([{ kind: 'technique', id: 'fire' }]);
  const main = openSheet(b);
  const stealth = row(main, 'Скрытность');
  const qp = stealth.querySelector('button.qp');
  // A10 names the row in the label: a screen reader hears which roll goes on the panel
  assert.equal(qp.getAttribute('aria-label'), 'На панель: Скрытность');
  assert.equal(text(stealth), 'Скрытность +4', 'the sign is drawn by the style, the row reads as before');
  click(qp);
  click(main.querySelectorAll('.card')[1].querySelector('.sv button.qp'));
  click(main.querySelectorAll('.card')[3].querySelector('.ab button.qp'));
  dom.flush();
  assert.equal(text(cellAt(b, 2).querySelector('.sl-glyph')), 'СпЛОВ', 'shown at once');
  t.mock.timers.tick(150);
  await settle();
  assert.equal(b.socket.requests('roll').length, 0, 'the row under ⊕ does not roll');
  assert.deepEqual(sentCells(b).map((op) => [op.at, op.cell.roll, op.was]), [[1, 'skill.stealth', null], [2, 'save.1', null], [3, 'stat.3', null]]);
  assert.equal(stealth.getAttribute('draggable'), null, 'rows of the sheet are not dragged');
});

test('«на панель» on an attack of the table and on a technique row', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { b } = playing([]);
  const main = openSheet(b);
  const rows = main.querySelectorAll('table.attacks tr');
  assert.deepEqual(rows[0].querySelectorAll('th').map(text), ['Атака', 'Попадание', 'Урон', 'Дальность', '']);
  click(byText(rows[1], 'button', 'на панель'));
  // A10: the techniques are rows of «Техники» that open on a click, with «на панель» inside
  const tech = main.querySelector('.sheet-techs .item');
  click(tech.querySelector('.t'));
  dom.flush();
  click(byText(main.querySelector('.sheet-techs .item'), 'button', 'на панель'));
  dom.flush();
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(sentCells(b).map((op) => [op.at, op.cell]), [[0, { kind: 'attack', id: 'blade' }], [1, { kind: 'technique', id: 'fire' }]]);
  assert.equal(b.socket.requests('roll').length, 0);
});

test('a sheet the viewer may not change the panel of has no ⊕ and no «на панель»', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  const other = { ...ilyaView(ALL), view: 'card', owner: 'Боря' };
  b.connect(snapshot({ chars: [ilyaView(ALL), { ...other, id: 'boris' }], tokens: [token('t1', 'yuli')], abilities: [FIRE] }));
  assert.equal(b.table.bar.canEdit('boris'), false);
  assert.equal(b.table.bar.canEdit('yuli'), true);
  assert.equal(b.table.bar.add('boris', { kind: 'roll', roll: 'init' }), false);
});
