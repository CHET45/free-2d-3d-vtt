// The sheet drawer (contract section 7.4 for the look editor host), rebuilt to the approved
// head: the tabs «Персонаж · О себе · Вид», the modes «Игра / Правка», following the selection.

import { dom, byText, click, press, text, type } from './fake-html.mjs';
import { card, gm, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html } from 'lit-html';
import { textTag } from '../../../shared/ids.ts';
import { DEFAULT_SWITCHES, defaultSheetV2 } from '../../../shared/model.ts';

const { headCounterFit, headLine, headLineFit, limitsLine, sheetTabOf } = await import('./sheet.ts');

beforeEach(() => dom.reset());

const drawer = (b) => b.hud.querySelector('.sheet');
const shown = (b) => b.app.ctx.ui.shell.dock.current() === 'sheet';
const tab = (b, label) => drawer(b).querySelectorAll('.sheet-tabs button').find((el) => text(el) === label);
const section = (b, id) => drawer(b).querySelector(`.sheet-body [data-tab="${id}"]`);
const fieldOf = (root, label) => root.querySelector(`[aria-label="${label}"]`);
const nameShown = (b) => text(drawer(b).querySelector('.sheet-head .sheet-name'));
const modeButton = (b, label) => drawer(b).querySelectorAll('.sheet-mode button').find((el) => text(el) === label);
const popBox = (b) => b.hud.querySelector('.sh-pop');

/** «Правка», as the viewer presses it. */
function edit(b) {
  click(modeButton(b, 'Правка'));
  dom.flush();
}

function owner(extra = {}, more = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий', extra), card('mirra', 'Мирра')], ...more }));
  return b;
}

function opened(extra, more) {
  const b = owner(extra, more);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  return b;
}

test('the sheet opens as the dock tab «Лист» with the head and its tabs, lies over the scene, and Escape closes it', () => {
  const b = owner();
  assert.equal(shown(b), false);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'sheet');
  assert.ok(b.app.ctx.ui.shell.dock.root.querySelector('.sh-page[data-tab="sheet"] .sheet'));
  // the dock never moves the camera (remark 3)
  assert.deepEqual(b.app.flights, []);
  assert.equal(nameShown(b), 'Юлий');
  assert.deepEqual(drawer(b).querySelectorAll('.sheet-tabs button').map(text), ['Персонаж', 'О себе']);
  // the sheet has no close button of its own: the dock's head closes the tab
  assert.equal(drawer(b).querySelector('button[aria-label="Закрыть лист"]'), null);
  assert.equal(drawer(b).querySelector('[role="dialog"]').getAttribute('aria-label'), 'Лист персонажа');

  assert.equal(b.app.key('Escape'), true);
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.current(), null);
  assert.deepEqual(b.app.flights, []);
  assert.equal(b.app.key('Escape'), false);
  // the bottom panel's menus hold Escape at 35; the sheet's own binding is at 20
  assert.ok(b.app.keys.some((k) => k.code === 'Escape' && k.order === 20));
});

test('the head: portrait of 46, name, the muted line and the mode switch; then tabs, the mini bar, temporary points, «Защита» and the counters on the panel', () => {
  const counters = [{ id: 'ce', name: 'ПЭ', cur: 5, max: 5, pinned: true }, { id: 'x', name: 'Скрытый', cur: 1, max: null, pinned: false }, { id: 'y', name: 'Удача', cur: 2, max: null, pinned: true }];
  const b = opened({ subtitle: '2 ур., стратег', vitals: { hp: 7, hpMax: 7, hpTemp: 3, counters } });
  const head = drawer(b).querySelector('.sheet-head');
  assert.equal(head.querySelector('.sheet-row1 .avatar').getAttribute('style').includes('--av-size:46px'), true);
  assert.equal(text(head.querySelector('.sheet-name')), 'Юлий');
  assert.equal(text(head.querySelector('.sheet-line1')), '2 ур., стратег');
  assert.deepEqual(head.querySelectorAll('.sheet-mode button').map(text), ['Игра', 'Правка']);
  assert.equal(modeButton(b, 'Игра').getAttribute('aria-pressed'), 'true');
  const row2 = head.querySelector('.sheet-row2');
  assert.deepEqual([...row2.children].map((el) => el.className), ['sh-seg sheet-tabs', 'sheet-mini', 'sh-chip sheet-temp', 'sh-chip sheet-def', 'sheet-ces', 'sheet-conds']);
  // the counter chips flow after «Защита» (at most three, then «ещё N»); with nothing behind it «ещё» is only measured
  assert.deepEqual([...row2.querySelector('.sheet-ces').children].map((el) => el.className), ['sh-chip sheet-ce', 'sh-chip sheet-ce', 'sh-chip sheet-more sheet-out']);
  assert.equal(text(row2.querySelector('.sheet-mini')), '7 / 7');
  assert.equal(text(row2.querySelector('.sheet-temp')), 'Временные хиты: 3');
  assert.equal(text(row2.querySelector('.sheet-def')), 'Защита 15');
  assert.equal(row2.querySelector('.sheet-def').tagName, 'BUTTON');
  // a counter that is not pinned stands on no panel and has no chip
  assert.deepEqual(row2.querySelectorAll('.sheet-ce').map(text), ['ПЭ 5/5', 'Удача 2']);
});

test('the muted line is the file v2\'s level, class, origin and profession; the subtitle while they are empty', () => {
  assert.equal(headLine({ subtitle: 'старое', level: 2, class: 'Стратег', origin: 'человек', profession: 'студент' }), '2 ур. · Стратег · человек · студент');
  assert.equal(headLine({ subtitle: 'старое', level: 3, class: 'Воин', origin: '', profession: '' }), '3 ур. · Воин');
  assert.equal(headLine({ subtitle: '1 ур., джаггернаут', level: 1, class: '', origin: '', profession: '' }), '1 ур., джаггернаут');
  assert.equal(headLine({ subtitle: 'без полей' }), 'без полей');
  // the mockup's line of «Правка»: rows and sections are dragged by their handles (A10 I3)
  assert.equal(limitsLine(), 'Правка: меняйте базовые числа, добавляйте, перетаскивайте и удаляйте строки и разделы. Всё сохраняется само. Пунктир показывает, что можно менять. Пределы: 24 счётчика, 40 особенностей, 200 предметов, 16 своих разделов.');
});

test('the mini bar and the temporary points open the hit point popover; «Вылечить» changes the number in the head', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened({ vitals: { hp: 20, hpMax: 31, hpTemp: 0, counters: [] } });
  const mini = drawer(b).querySelector('button.sheet-mini');
  click(mini);
  dom.flush();
  assert.equal(popBox(b).hidden, false);
  assert.ok(popBox(b).querySelector('.hpop'));
  popBox(b).querySelector('.hpop-in').value = '4';
  click(byText(popBox(b), 'button', 'Вылечить'));
  dom.flush();
  assert.equal(popBox(b).hidden, true);
  assert.equal(text(drawer(b).querySelector('.sheet-mini')), '24 / 31');
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch').at(-1).set.vitals, { hp: 24, was: { hp: 20 } });

  click(drawer(b).querySelector('button.sheet-temp'));
  dom.flush();
  assert.ok(popBox(b).querySelector('.hpop'));
  // a second press on the same chip closes it
  click(drawer(b).querySelector('button.sheet-temp'));
  dom.flush();
  assert.equal(popBox(b).hidden, true);
});

test("«Защита» is a button that opens what the number is made of in either mode, with no field; a second press closes it", () => {
  const b = opened();
  const chip = () => drawer(b).querySelector('.sheet-def');
  click(chip());
  dom.flush();
  assert.match(text(popBox(b)), /Защита 15/);
  assert.equal(popBox(b).querySelector('input'), null);
  click(chip());
  dom.flush();
  assert.equal(popBox(b).hidden, true);
  edit(b);
  click(chip());
  dom.flush();
  // the override is set in the section «Бой», not in the popover
  assert.match(text(popBox(b)), /Защита 15/);
  assert.equal(popBox(b).querySelector('input'), null);
});

test('«Игра» renders no field outside the popovers; «Правка» renders them, outlined, with the limits under the head', () => {
  const counters = [{ id: 'ce', name: 'ПЭ', cur: 2, max: 5 }];
  const b = opened({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters } });
  assert.equal(drawer(b).querySelectorAll('input').length, 0);
  assert.equal(drawer(b).querySelector('.sheet-limits'), null);
  assert.equal(drawer(b).querySelector('.sheet-inner').classList.contains('editing'), false);
  edit(b);
  assert.ok(drawer(b).querySelectorAll('input').length > 10);
  for (const label of ['Имя', 'Подзаголовок', 'СИЛ', 'Максимум', 'Защита', 'Скорость, фт', 'Название: ПЭ', 'Максимум: ПЭ', 'Название счётчика']) assert.ok(fieldOf(drawer(b), label), label);
  assert.ok(drawer(b).querySelector('.sheet-inner').classList.contains('editing'));
  assert.equal(text(drawer(b).querySelector('.sheet-head .sheet-limits')), limitsLine());
  click(modeButton(b, 'Игра'));
  dom.flush();
  assert.equal(drawer(b).querySelectorAll('input').length, 0);
});

test('a counter in «Игра»: minus and plus change it, the number opens the number popover', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const counters = [{ id: 'ce', name: 'ПЭ', cur: 2, max: 5 }];
  const b = opened({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters } });
  const row = section(b, 'main').querySelector('.counter-play');
  assert.equal(text(row.querySelector('.counter-name')), 'ПЭ');
  click(row.querySelector('[aria-label="Убавить: ПЭ"]'));
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch').at(-1).set, { counters: [{ op: 'set', id: 'ce', cur: 1, was: 2 }] });
  click(section(b, 'main').querySelector('.counter-val'));
  dom.flush();
  assert.ok(popBox(b).querySelector('.npop'));
});

test('the mode returns to «Игра» when the subject changes', () => {
  const b = owner({}, { chars: [sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')] });
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  edit(b);
  assert.equal(modeButton(b, 'Правка').getAttribute('aria-pressed'), 'true');
  b.table.openSheet({ char: 'yuli', token: null }, { tab: 'look' });
  dom.flush();
  assert.equal(modeButton(b, 'Правка').getAttribute('aria-pressed'), 'true', 'the same subject keeps the mode');
  b.table.openSheet({ char: 'nadya', token: null });
  dom.flush();
  assert.equal(nameShown(b), 'Надя');
  assert.equal(modeButton(b, 'Игра').getAttribute('aria-pressed'), 'true');
  assert.equal(drawer(b).querySelectorAll('input').length, 0);
});

test('with the tab open, selecting a figurine shows its character at once; nothing selected: the player\'s own', () => {
  const b = owner({}, { tokens: [token('t1', 'yuli'), token('m1', 'mirra')] });
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  b.store.select('m1');
  dom.flush();
  assert.equal(nameShown(b), 'Мирра');
  assert.equal(drawer(b).querySelector('.sheet-body'), null, 'another player\'s character: the head, no sections');
  b.store.select(null);
  dom.flush();
  assert.equal(nameShown(b), 'Юлий');
  assert.deepEqual(b.table.ctx.ui.shell.dock.current(), 'sheet');
});

test('a hidden tab does not follow, and shows the selected figurine\'s character when it comes back', () => {
  const b = owner({}, { tokens: [token('t1', 'yuli'), token('m1', 'mirra')] });
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  b.app.ctx.ui.shell.dock.addTab({ id: 'probe', label: 'Проба' });
  b.app.ctx.ui.shell.dock.show('probe');
  b.store.select('m1');
  dom.flush();
  assert.equal(b.table.ctx.ui.shell.dock.current(), 'probe');
  b.app.ctx.ui.shell.dock.show('sheet');
  dom.flush();
  assert.equal(nameShown(b), 'Мирра');
});

test('the GM with nothing selected sees the last character shown; the empty line only before any was', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин'), gm('rin', 'Рин')], tokens: [token('g1', 'goblin')] }));
  b.app.key('KeyC');
  dom.flush();
  assert.equal(text(drawer(b).querySelector('.sheet-none')), 'Выберите фигурку, чтобы открыть её лист.');
  b.store.select('g1');
  dom.flush();
  assert.equal(nameShown(b), 'Гоблин');
  b.store.select(null);
  dom.flush();
  assert.equal(nameShown(b), 'Гоблин', 'deselecting keeps the character');
  b.app.key('KeyC');
  dom.flush();
  assert.equal(shown(b), false);
  b.app.key('KeyC');
  dom.flush();
  assert.equal(nameShown(b), 'Гоблин');
});

test('a character named by the GM stays until another is selected or named', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин'), gm('rin', 'Рин'), gm('ork', 'Орк')], tokens: [token('g1', 'goblin'), token('o1', 'ork')] }));
  b.store.select('g1');
  b.table.openSheet({ char: 'rin', token: null });
  dom.flush();
  assert.equal(nameShown(b), 'Рин');
  b.store.select(null);
  dom.flush();
  assert.equal(nameShown(b), 'Рин');
  b.store.select('o1');
  dom.flush();
  assert.equal(nameShown(b), 'Орк');
});

test('a render on an unrelated delta replaces no node: a text being selected stays the same object', () => {
  const b = opened({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 2, max: 5 }] } });
  const nameEl = drawer(b).querySelector('.sheet-name');
  const nameText = nameEl.childNodes.find((n) => n.nodeType === 3 && n.data === 'Юлий');
  assert.ok(nameText);
  const counterName = section(b, 'main').querySelector('.counter-play .counter-name');
  const statCard = section(b, 'main').querySelector('.g3 .card .ab');
  b.delta({ chars: [card('mirra', 'Мирра Вершинина')] });
  dom.flush();
  assert.equal(drawer(b).querySelector('.sheet-name'), nameEl);
  assert.ok(nameEl.childNodes.includes(nameText));
  assert.equal(section(b, 'main').querySelector('.counter-play .counter-name'), counterName);
  assert.ok(statCard);
  assert.equal(section(b, 'main').querySelector('.g3 .card .ab'), statCard);
  // the subject's own change updates values in place too
  b.delta({ chars: [sheet('yuli', 'Юлий', { rev: 2, defense: 16, vitals: { hp: 20, hpMax: 31, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 2, max: 5 }] } })] });
  dom.flush();
  assert.equal(drawer(b).querySelector('.sheet-name'), nameEl);
  assert.equal(section(b, 'main').querySelector('.counter-play .counter-name'), counterName);
  assert.equal(section(b, 'main').querySelector('.g3 .card .ab'), statCard);
  assert.equal(text(drawer(b).querySelector('.sheet-def')), 'Защита 16');
});

test('hiding the dock closes the sheet, so an edit in a field is not lost on the next open', () => {
  const b = opened();
  click(b.app.ctx.ui.shell.dock.root.querySelector('[data-act="hide"]'));
  dom.flush();
  assert.equal(b.table.ctx.ui.shell.dock.current(), null);
  assert.equal(b.table.ctx.ui.shell.dock.root.querySelector('.sheet-inner'), null);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'sheet');
  assert.equal(nameShown(b), 'Юлий');
});

test("the key C opens the sheet of the viewer's own character and closes it again", () => {
  const b = owner();
  assert.equal(b.app.key('KeyC'), true);
  dom.flush();
  assert.equal(shown(b), true);
  assert.deepEqual(b.table.ctx.ui.shell.dock.current(), 'sheet');
  assert.equal(nameShown(b), 'Юлий');
  assert.equal(b.app.key('KeyC'), true);
  dom.flush();
  assert.equal(shown(b), false);
});

test('the key C on the selected own figurine opens its sheet for that figurine', () => {
  const b = owner({}, { tokens: [token('t1', 'yuli')] });
  // the sheet hands its target to the slot's blocks (drawn in «Правка»): the figurine shows there
  let target = null;
  b.table.slots.sheetExtra = (which, t) => {
    if (which === 'bio') target = t;
    return null;
  };
  b.store.select('t1');
  b.app.key('KeyC');
  dom.flush();
  assert.equal(shown(b), true);
  assert.deepEqual(b.table.ctx.ui.shell.dock.current(), 'sheet');
  edit(b);
  assert.deepEqual(target, { char: 'yuli', token: 't1' });
});

test('with no character of their own, the key C shows the tab with a way to choose one', () => {
  const b = tableBench();
  b.connect(snapshot({ chars: [card('mirra', 'Мирра')] }));
  b.app.key('KeyC');
  dom.flush();
  assert.equal(shown(b), true);
  assert.match(text(drawer(b).querySelector('.sheet-none')), /Здесь будет лист вашего персонажа/);
  assert.equal(text(drawer(b).querySelector('.sheet-none button')), 'Выбрать персонажа');
  assert.equal(drawer(b).querySelector('.sheet-inner'), null);
  b.app.key('KeyC');
  dom.flush();
  assert.equal(shown(b), false);
});

test('on the GM page with nothing selected C shows the empty sheet and the console stays a tab away', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин')] }));
  const dock = b.app.ctx.ui.shell.dock;
  dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  b.table.hudButtons.addDockButton({ tab: 'gm', label: 'Консоль', key: 'G', icon: 'gm', order: 40 });
  dock.show('gm');
  dom.flush();
  b.app.key('KeyC');
  dom.flush();
  assert.equal(dock.current(), 'sheet');
  assert.equal(text(drawer(b).querySelector('.sheet-none')), 'Выберите фигурку, чтобы открыть её лист.');
  const consoleButton = [...b.hud.querySelector('.sh-buttons').querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Консоль (G)');
  click(consoleButton);
  dom.flush();
  assert.equal(dock.current(), 'gm');
});

test('the button «Лист» of the bottom panel follows the dock however the sheet opens and closes', () => {
  const b = owner();
  const button = () => [...b.hud.querySelector('.sh-buttons').querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Лист (C)');
  dom.flush();
  assert.equal(button().classList.contains('active'), false);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(button().classList.contains('active'), true);
  click(b.app.ctx.ui.shell.dock.root.querySelector('[data-act="hide"]'));
  dom.flush();
  assert.equal(button().classList.contains('active'), false);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(b.app.key('Escape'), true);
  dom.flush();
  assert.equal(button().classList.contains('active'), false);
});

test('in a floating window closeSheet closes the window, and closing the window keeps the character', () => {
  const b = opened();
  const dock = b.app.ctx.ui.shell.dock;
  dock.float('sheet');
  dom.flush();
  const win = () => b.hud.querySelector('.sh-float[data-tab="sheet"]');
  assert.equal(win().hidden, false);
  click(win().querySelector('[data-act="close"]'));
  dom.flush();
  assert.equal(win().hidden, true);
  b.app.key('KeyC');
  dom.flush();
  assert.equal(win().hidden, false);
  assert.equal(nameShown(b), 'Юлий');
  b.table.closeSheet();
  dom.flush();
  assert.equal(win().hidden, true);
  assert.equal(drawer(b).querySelector('.sheet-inner'), null);
});

test('a sheet left open under another dock tab keeps its character, and Escape hides that tab, not the sheet', () => {
  const b = opened();
  b.app.ctx.ui.shell.dock.addTab({ id: 'probe', label: 'Проба' });
  b.app.ctx.ui.shell.dock.show('probe');
  dom.flush();
  assert.deepEqual(b.table.ctx.ui.shell.dock.current(), 'probe');
  // the dock's own Escape (order 15) hides the tab shown; the sheet's (order 20) leaves it alone
  assert.equal(b.app.key('Escape'), true);
  assert.equal(b.table.ctx.ui.shell.dock.current(), null);
  b.app.ctx.ui.shell.dock.show('sheet');
  dom.flush();
  assert.equal(nameShown(b), 'Юлий');
});

test('a click on a tab shows only that tab', () => {
  const b = opened();
  assert.equal(section(b, 'main').hidden, false);
  assert.equal(section(b, 'look'), null);
  click(tab(b, 'О себе'));
  dom.flush();
  assert.equal(section(b, 'bio').hidden, false);
  assert.equal(section(b, 'main').hidden, true);
  assert.equal(tab(b, 'О себе').getAttribute('aria-selected'), 'true');
  // sections are headed with the mockup's h4
  assert.ok(section(b, 'main').querySelectorAll('h4').length >= 3);
  assert.equal(section(b, 'main').querySelector('h3'), null);
});

test('«Персонаж»: six scores under the campaign labels; «Правка» edits them, hit points and speed in feet and metres', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened();
  const body = () => section(b, 'main');
  assert.match(text(body()), /Характеристики/);
  // «Игра» reads them on the cards of the mockup (#abil): label, value, modifier
  assert.deepEqual(body().querySelectorAll('.g3 .card .ab').map(text), ['СИЛ 10 +0', 'ЛОВ 11 +0', 'ТЕЛ 12 +1', 'ИНТ 13 +1', 'МДР 14 +2', 'ХАР 15 +2']);
  edit(b);
  for (const label of ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР']) assert.ok(fieldOf(body(), label), label);
  assert.equal(fieldOf(body(), 'ТЕЛ').value, '12');
  assert.match(text(body()), /9 м \(30 фт\)/);
  type(fieldOf(body(), 'ЛОВ'), '18');
  press(fieldOf(body(), 'ЛОВ'), 'Enter');
  type(fieldOf(body(), 'Хиты'), '-3');
  press(fieldOf(body(), 'Хиты'), 'Enter');
  type(fieldOf(body(), 'Скорость, фт'), '35');
  press(fieldOf(body(), 'Скорость, фт'), 'Enter');
  t.mock.timers.tick(150);
  const sent = b.socket.requests('char:patch').map((r) => r.set);
  assert.deepEqual(sent.find((s) => s.stats)?.stats, [10, 18, 12, 13, 14, 15]);
  assert.deepEqual(sent.find((s) => s.vitals)?.vitals, { hp: 20, was: { hp: 23 } });
  assert.equal(sent.find((s) => s.speed !== undefined)?.speed, 35);
});

test('the GM closes the sheets while a player types: the text stands on the page to be copied, and nothing says «Сохранено»', async () => {
  const text0 = 'Чует воду за сто шагов и знает всех перевозчиков по имени.';
  const b = opened({ features: [{ id: 'f1', name: 'Чутьё', source: 'other', when: 'passive', text: '', counter: null, bonuses: [] }] });
  edit(b);
  click(drawer(b).querySelector('[data-key="feat:f1"] .t'));
  dom.flush();
  const area = fieldOf(drawer(b), 'Текст особенности: Чутьё');
  area.focus();
  type(area, text0);
  b.socket.answer('char:patch', () => ({ ok: false, code: 'locked' }));
  b.socket.fire('settings', { ...DEFAULT_SWITCHES, lockSheets: true });
  dom.flush();
  for (const end = performance.now() + 10_000; !document.querySelector('.unsaved') && performance.now() < end;) {
    await new Promise((r) => setTimeout(r, 20));
    await settle();
    dom.flush();
  }
  const card0 = document.querySelector('.unsaved');
  assert.ok(card0);
  assert.equal(card0.querySelector('textarea').value, text0);
  assert.match(text(card0), /Ведущий закрыл листы от правки\./);
  assert.match(text(drawer(b).querySelector('.save-state')), /Последняя правка не сохранена/);
  click(byText(card0, 'button', 'Закрыть'));
  assert.equal(document.querySelector('.unsaved'), null);
});

test('under a sheet lock a player keeps HP, counters and notes, and «Правка» is off with the reason', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const counters = [{ id: 'ce', name: 'ПЭ', cur: 2, max: 5 }];
  const b = opened({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters } }, { settings: { lockSheets: true } });
  const d = drawer(b);
  assert.match(text(d), /Ведущий закрыл листы от правки\. Хиты, счётчики, вещи, записи и тексты «О себе» менять можно\./);
  const locked = modeButton(b, 'Правка');
  assert.equal(locked.disabled, true);
  assert.equal(locked.getAttribute('title'), 'Ведущий закрыл листы');
  click(locked);
  dom.flush();
  assert.equal(d.querySelectorAll('input').length, 0);
  // the hit point popover (from the mini bar and from the temporary points), the counter's steps and the notes stay
  click(d.querySelector('button.sheet-temp'));
  dom.flush();
  assert.ok(popBox(b).querySelector('.hpop'));
  click(d.querySelector('button.sheet-temp'));
  dom.flush();
  click(d.querySelector('button.sheet-mini'));
  dom.flush();
  assert.ok(popBox(b).querySelector('.hpop'));
  b.app.ctx.ui.shell.pop.close();
  click(section(b, 'main').querySelector('[aria-label="Прибавить: ПЭ"]'));
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch').at(-1).set, { counters: [{ op: 'set', id: 'ce', cur: 3, was: 2 }] });
  // the notes live on the page «Заметки» of «Записи», whose edits the lock leaves open
  click(tab(b, 'О себе'));
  dom.flush();
  assert.ok(byText(section(b, 'bio'), 'button', 'Открыть'));
});

test('the sheets closed while a player is in «Правка»: the sheet falls back to «Игра»', () => {
  const b = opened();
  edit(b);
  assert.ok(drawer(b).querySelectorAll('input').length > 0);
  b.socket.fire('settings', { ...DEFAULT_SWITCHES, lockSheets: true });
  dom.flush();
  assert.equal(drawer(b).querySelectorAll('input').length, 0);
  assert.equal(modeButton(b, 'Игра').getAttribute('aria-pressed'), 'true');
});

test('the GM may always switch to «Правка», sheets closed or not', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, settings: { lockSheets: true }, chars: [gm('goblin', 'Гоблин')] }));
  b.table.openSheet({ char: 'goblin', token: null });
  dom.flush();
  assert.equal(modeButton(b, 'Правка').disabled, false);
  edit(b);
  assert.equal(modeButton(b, 'Правка').getAttribute('aria-pressed'), 'true');
  assert.ok(fieldOf(drawer(b), 'Защита'));
});

test('somebody else\'s character opens read-only and says so', () => {
  const b = owner();
  b.table.openSheet({ char: 'mirra', token: null });
  dom.flush();
  const d = drawer(b);
  assert.match(text(d), /Это чужой персонаж: только просмотр\./);
  assert.match(text(d), /Только просмотр/);
  // the head with name and portrait, the hit points read, and no sections, no mode, nothing to type into
  assert.equal(nameShown(b), 'Мирра');
  assert.ok(d.querySelector('.sheet-head .avatar'));
  assert.equal(text(d.querySelector('.sheet-head .sheet-mini')), '23 / 31');
  assert.equal(d.querySelector('button.sheet-mini'), null);
  assert.equal(d.querySelector('.sheet-tabs'), null);
  assert.equal(d.querySelector('.sheet-body'), null);
  assert.equal(d.querySelector('.sheet-mode'), null);
  assert.equal(d.querySelectorAll('input').length, 0);
});

test('a template opened from its figurine names it, and its vitals are the figurine\'s', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })], tokens: [token('g1', 'goblin', { vitals, label: 'Гоблин 1' })] }));
  b.table.openSheet({ char: 'goblin', token: 'g1' });
  dom.flush();
  assert.match(text(drawer(b)), /Шаблон\. Хиты и счётчики — у фигурки «Гоблин 1», остальное общее\./);
  assert.equal(nameShown(b), 'Гоблин 1');
  assert.equal(text(drawer(b).querySelector('.sheet-mini')), '7 / 7');
  edit(b);
  type(fieldOf(drawer(b), 'Хиты'), '3');
  press(fieldOf(drawer(b), 'Хиты'), 'Enter');
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'g1', vitals: { hp: 3 } }]);
});

test('counters: an empty line, adding through the server, editing a row, removing in two steps, the limit', async (t) => {
  const b = opened();
  edit(b);
  const body = () => section(b, 'main');
  assert.match(text(body()), /Счётчиков нет\. Добавьте, например, «Ячейки 1-го круга»\./);
  b.socket.answer('char:patch', (req) => {
    if (req.set.counters?.[0]?.op === 'add') {
      b.socket.fire('delta', { chars: [sheet('yuli', 'Юлий', { vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters: [{ id: 'c1', name: req.set.counters[0].name, cur: 0, max: null }] } })] });
    }
    return { ok: true, rev: 2 };
  });
  const name = fieldOf(body(), 'Название счётчика');
  assert.equal(name.getAttribute('placeholder'), 'Название счётчика');
  click(byText(body(), 'button', '+ счётчик'));
  assert.equal(document.activeElement, name, 'without a name the hand is led to its field');
  type(name, 'Проклятая энергия');
  click(byText(body(), 'button', '+ счётчик'));
  await settle();
  assert.deepEqual(b.socket.requests('char:patch')[0], { id: 'yuli', set: { counters: [{ op: 'add', name: 'Проклятая энергия', cur: 0, max: null }] } });
  assert.equal(name.value, '');
  const row = body().querySelector('.counter-edit');
  assert.ok(row);
  assert.equal(fieldOf(row, 'Максимум: Проклятая энергия').getAttribute('title'), 'без предела');

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const max = fieldOf(row, 'Максимум: Проклятая энергия');
  type(max, '3');
  press(max, 'Enter');
  t.mock.timers.tick(1000);
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  const sent = b.socket.requests('char:patch').slice(1).flatMap((r) => r.set.counters);
  assert.deepEqual(Object.assign({}, ...sent), { op: 'set', id: 'c1', max: 3, cur: 3 }, 'a new pool is full');
  const remove = row.querySelector('button[title="Убрать счётчик"]');
  click(remove);
  click(remove);
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch').at(-1), { id: 'yuli', set: { counters: [{ op: 'remove', id: 'c1' }] } });
});

test('the counter list stops at its limit', () => {
  const counters = Array.from({ length: 24 }, (_, i) => ({ id: `c${i}`, name: `С${i}`, cur: 0, max: null }));
  const b = opened({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters } });
  edit(b);
  assert.match(text(section(b, 'main')), /Не больше 24 счётчиков\./);
  assert.equal(byText(section(b, 'main'), 'button', '+ счётчик').disabled, true);
  assert.match(text(section(b, 'main')), /24 из 24/);
});

test('«О себе» edits no old notes any more (ruling M8): a line leads to «Записи» → «Страницы» → «Заметки»', () => {
  const b = opened({ ...defaultSheetV2('Аня'), records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [{ id: 'notes', title: 'Заметки', text: 'меч', vis: 'gm' }] } });
  click(tab(b, 'О себе'));
  dom.flush();
  const bio = section(b, 'bio');
  assert.equal(bio.querySelector('textarea[aria-label="Заметки"]'), null);
  assert.equal(bio.querySelector('.notes'), null);
  assert.match(text(bio), /Заметки теперь в «Записи» → «Страницы» → «Заметки»/);
  click(byText(bio, 'button', 'Открыть'));
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'records');
  const rec = b.hud.querySelector('.rec');
  assert.equal(rec.querySelector('.rec-sub button[aria-pressed="true"]').textContent.trim(), 'Страницы');
  const page = rec.querySelector('.rec-item[data-id="notes"]');
  assert.ok(page.classList.contains('open'));
  assert.equal(page.querySelector('textarea').value, 'меч');
});

test('text left in the old notes is moved onto the page first; the old field is cleared only after the server took the page', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pages = [{ id: 'notes', title: 'Заметки', text: 'меч', vis: 'gm' }];
  const b = opened({ ...defaultSheetV2('Аня'), notes: 'лук и стрелы', records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages } });
  b.socket.answer('char:patch', () => ({ ok: true }));
  click(tab(b, 'О себе'));
  dom.flush();
  const bio = section(b, 'bio');
  assert.equal(text(bio.querySelector('.sheet-old-notes pre')), 'лук и стрелы');
  const before = b.socket.requests('char:patch').length;
  click(byText(bio, 'button', 'Перенести на страницу «Заметки»'));
  // a second press while the first is out sends nothing more
  click(byText(section(b, 'bio'), 'button', 'Перенести на страницу «Заметки»') ?? bio);
  t.mock.timers.tick(150);
  await settle();
  t.mock.timers.tick(150);
  await settle();
  const sent = b.socket.requests('char:patch').slice(before);
  // the ordered pair: the page in one request, then the old field in another, never the other way round
  assert.equal(sent.length, 2, JSON.stringify(sent));
  assert.deepEqual(sent[0], { id: 'yuli', set: { ops: [{ op: 'patch', list: 'pages', id: 'notes', set: { text: 'меч\n\nлук и стрелы' } }] } });
  assert.deepEqual(Object.keys(sent[1].set), ['notes']);
  assert.equal(sent[1].set.notes.text, '');
});

test('a refused page leaves the old notes untouched and says so', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pages = [{ id: 'notes', title: 'Заметки', text: 'меч', vis: 'gm' }];
  const b = opened({ ...defaultSheetV2('Аня'), notes: 'лук и стрелы', records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages } });
  b.socket.answer('char:patch', () => ({ ok: false, code: 'limit', path: '/ops/0', msg: 'не больше 200' }));
  click(tab(b, 'О себе'));
  dom.flush();
  const before = b.socket.requests('char:patch').length;
  click(byText(section(b, 'bio'), 'button', 'Перенести на страницу «Заметки»'));
  t.mock.timers.tick(150);
  await settle();
  t.mock.timers.tick(150);
  await settle();
  const sent = b.socket.requests('char:patch').slice(before);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].set.ops && sent[0].set.notes === undefined);
  assert.ok(b.toasts.at(-1).startsWith('Не перенесено'), b.toasts.at(-1));
  assert.equal(text(section(b, 'bio').querySelector('.sheet-old-notes pre')), 'лук и стрелы');
});

test('old look links open the character tab and never mount a look editor or rewrite saved appearance', async () => {
  const b = opened();
  const calls = [];
  b.table.slots.lookEditor = () => { calls.push('mount'); return { update() {}, dispose() {} }; };
  b.table.openSheet({ char: 'yuli', token: null }, { tab: 'look' });
  dom.flush();
  await settle();
  assert.equal(section(b, 'main').hidden, false);
  assert.equal(section(b, 'look'), null);
  assert.deepEqual(calls, []);
  assert.deepEqual(b.socket.requests('char:patch'), []);
});

test('the head tells whether edits are on their way, saved, waiting for the link, or not allowed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened();
  const state = () => text(drawer(b).querySelector('.save-state'));
  assert.equal(state(), '');
  edit(b);
  type(fieldOf(drawer(b), 'Подзаголовок'), '1 ур.');
  press(fieldOf(drawer(b), 'Подзаголовок'), 'Enter');
  dom.flush();
  assert.equal(state(), 'Сохраняю…');
  t.mock.timers.tick(150);
  b.socket.waiting.at(-1).done(null, { ok: true, rev: 2 });
  await settle();
  assert.equal(state(), 'Сохранено');
  b.drop();
  assert.equal(state(), 'Нет связи — сохраню, когда она вернётся');
});

test('a character just made opens in «Правка» with its name field focused', async () => {
  const b = owner();
  b.table.openSheet({ char: 'yuli', token: null }, { fresh: true });
  dom.flush();
  await settle();
  assert.equal(modeButton(b, 'Правка').getAttribute('aria-pressed'), 'true');
  assert.equal(document.activeElement, fieldOf(drawer(b), 'Имя'));
});

test('a character deleted while its sheet is open: the drawer says so, a toast tells, and it closes after two seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened();
  b.delta({ gone: { chars: ['yuli'] } });
  assert.match(text(drawer(b)), /Этого персонажа больше нет\./);
  assert.ok(b.toasts.includes('Персонаж «Юлий» удалён'));
  t.mock.timers.tick(2000);
  dom.flush();
  assert.equal(shown(b), false);
});

test('an owner may give the character up in two steps; the sheet then closes', async () => {
  const b = opened();
  b.socket.answer('char:release', (req) => {
    b.socket.fire('delta', { chars: [card(req.id, 'Юлий', { owner: null })] });
    return { ok: true };
  });
  assert.equal(byText(drawer(b), 'button', 'Отказаться от персонажа'), null, 'giving up is «Правка»');
  edit(b);
  const release = byText(drawer(b), 'button', 'Отказаться от персонажа');
  assert.match(text(release), /Точно отказаться\? Персонаж останется в игре/);
  click(release);
  assert.deepEqual(b.socket.requests('char:release'), []);
  click(release);
  await settle();
  assert.deepEqual(b.socket.requests('char:release'), [{ id: 'yuli' }]);
  assert.equal(shown(b), false);
});

test('at a table of personal links the owner is not offered to give the character up: the GM decides who owns what', () => {
  const b = opened({}, { you: { role: 'player', name: 'Аня', keyed: true } });
  edit(b);
  assert.equal(byText(drawer(b), 'button', 'Отказаться от персонажа'), null);
});

test('removing the appearance tab leaves the saved portrait in the head and exposes no appearance upload controls', () => {
  const portrait = '0123456789abcdef0123.webp';
  const b = opened({ portrait });
  edit(b);
  assert.equal(b.store.char('yuli').portrait, portrait);
  assert.equal(drawer(b).querySelector('input[type="file"]'), null);
  assert.equal(byText(drawer(b), 'button', 'Загрузить портрет'), null);
  assert.ok(drawer(b).querySelector('.sheet-head .avatar img'));
  assert.deepEqual(b.socket.requests('asset:ticket'), []);
});

test('the GM blocks of the slot are drawn at the end of «Персонаж» and «О себе» in «Правка» only', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин')] }));
  b.table.slots.sheetExtra = (which) => html`<div class="gm-extra">${which}</div>`;
  b.table.openSheet({ char: 'goblin', token: null });
  dom.flush();
  assert.equal(section(b, 'main').querySelector('.gm-extra'), null);
  assert.equal(section(b, 'bio').querySelector('.gm-extra'), null);
  edit(b);
  assert.equal(text(section(b, 'bio').querySelector('.gm-extra')), 'bio');
  assert.equal(text(section(b, 'main').querySelector('.gm-extra')), 'main');
  assert.equal(byText(drawer(b), 'button', 'Отказаться от персонажа'), null);
});

test('a tab the drawer does not have opens «Персонаж»; the ids of the old tabs map to the new ones', () => {
  const b = owner();
  b.table.openSheet({ char: 'yuli', token: null }, { tab: 'nope' });
  dom.flush();
  assert.equal(section(b, 'main').hidden, false);
  for (const [id, to] of [['notes', 'bio'], ['look', 'main'], ['abilities', 'main'], ['bio', 'bio'], ['sheet', 'main'], ['main', 'main']]) {
    b.table.openSheet({ char: 'yuli', token: null }, { tab: id });
    dom.flush();
    assert.equal(section(b, to).hidden, false, id);
  }
  assert.equal(sheetTabOf('constructor'), null);
  assert.equal(sheetTabOf(undefined), null);
});

// ── fix round 1 ──

const pinnedCounters = (n) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: i === 0 ? 'Очень длинное название счётчика для проверки' : `С${i}`, cur: i, max: 30, pinned: true }));

test('the head shows at most three counter chips, then «ещё N»: with 0, 1, 3, 4, 8 and 24 pinned counters it never holds more than four chips', () => {
  for (const n of [0, 1, 3, 4, 8, 24]) {
    dom.reset();
    const b = opened({ vitals: { hp: 123, hpMax: 123, hpTemp: 12, counters: pinnedCounters(n) } });
    const row2 = drawer(b).querySelector('.sheet-row2');
    const chips = row2.querySelectorAll('.sheet-ce');
    const more = row2.querySelector('.sheet-more');
    assert.equal(chips.length, Math.min(n, 3), `${n} pinned`);
    if (n > 3) assert.equal([text(more), more.classList.contains('sheet-out')].join(), `ещё ${n - 3},false`, `${n} pinned`);
    else if (n > 0) assert.equal(more.classList.contains('sheet-out'), true, `${n} pinned`);
    else assert.equal(more, null, `${n} pinned`);
    // the head's row two never holds more pieces than with three chips and «ещё»: tabs, mini bar, temporary, «Защита», 3 + 1
    assert.ok(row2.children.length <= 8, `${n} pinned`);
  }
});

// ── acceptance of 5fcb5bf: the head never has more lines than the mockup's three ──

test('the counter chips that fit on the line of «Защита», each shrunk to its least width, are shown; the rest go behind «ещё N»', () => {
  const at = (room, chips, total, more = 50) => headCounterFit({ room, chips, total, min: 54, gap: 6, more });
  // Илья at 1300: about 198 px after «Защита»; three chips shrink to 54 each: 174
  assert.equal(at(198, [60, 70, 80], 3), 3);
  // a chip narrower than the least width keeps its own
  assert.equal(at(40, [40], 1), 1);
  // three do not fit; two need «ещё 1» after them: 54 + 6 + 54 + 6 + 50 = 170; one with «ещё 2»: 110
  assert.equal(at(169, [60, 70, 80], 3), 1);
  assert.equal(at(170, [60, 70, 80], 3), 2);
  // nothing fits beside «ещё N»: it alone stands there
  assert.equal(at(100, [60, 70, 80], 3), 0);
  // at most three chips, however wide the room
  assert.equal(at(2000, [60, 70, 80], 8), 3);
  // the one fit tolerance of the panel (half a pixel)
  assert.equal(at(173.5, [60, 70, 80], 3), 3);
  assert.equal(at(173.4, [60, 70, 80], 3), 2);
  assert.equal(at(500, [], 0), 0);
});

test('the head measures the line of «Защита» after a relayout and moves the chips that do not fit behind «ещё N»', () => {
  const b = opened({ vitals: { hp: 7, hpMax: 7, hpTemp: 0, counters: pinnedCounters(3) } });
  const row2 = drawer(b).querySelector('.sheet-row2');
  const rect = (left, width) => () => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 });
  row2.getBoundingClientRect = rect(862, 414);
  row2.querySelector('.sheet-def').getBoundingClientRect = rect(1000, 80);
  for (const c of row2.querySelectorAll('.sheet-ce')) c.getBoundingClientRect = rect(0, 70);
  row2.querySelector('.sheet-more').getBoundingClientRect = rect(0, 50);
  // the line has 1276 − 1080 − 6 = 190 px after «Защита»; three chips need at least 3 × 4.5em
  b.app.ctx.ui.shell.relayout();
  dom.flush();
  const chips = () => drawer(b).querySelectorAll('.sheet-ce');
  const out = () => chips().map((c) => c.classList.contains('sheet-out'));
  const more = () => drawer(b).querySelector('.sheet-more');
  // 4.5em at the fallback of 12 px: 54; three need 174 ≤ 190
  assert.deepEqual(out(), [false, false, false]);
  assert.equal(more().classList.contains('sheet-out'), true);
  // «Защита» further right: 116 px are left, one chip and «ещё 2»
  row2.querySelector('.sheet-def').getBoundingClientRect = rect(1074, 80);
  b.app.ctx.ui.shell.relayout();
  dom.flush();
  assert.deepEqual(out(), [false, true, true]);
  assert.deepEqual([text(more()), more().classList.contains('sheet-out')], ['ещё 2', false]);
  // a page that lays nothing out (width 0) keeps what it shows
  row2.getBoundingClientRect = rect(0, 0);
  b.app.ctx.ui.shell.relayout();
  dom.flush();
  assert.deepEqual(out(), [false, true, true]);
});

test('everything after «Защита» shares one line: the counters shrink, «+ состояние» becomes «+», the counters go behind «ещё N», the conditions fold; death saves never fold (A10 C1)', () => {
  const base = { chips: [144, 168, 112], total: 3, min: 54, gap: 6, more: 50, death: 0, deathBare: 0, conds: [], fold: 96, add: 86, addMini: 25 };
  const fit = (chips, compact, fold) => ({ chips, compact, fold, more: true, bare: false, add: true });
  // Илья at 1300 without a condition: 205 px after «Защита»; three chips at their least width and «+» fill 204
  assert.deepEqual(headLineFit({ ...base, room: 205 }), fit(3, true, false));
  // with room for everything the add chip keeps its words
  assert.deepEqual(headLineFit({ ...base, room: 300 }), fit(3, false, false));
  // the words of the button go when every name is then whole (85 + 95 + 80 and two gaps, «+»), and stay when a name is cut all the same
  assert.deepEqual(headLineFit({ ...base, chips: [85, 95, 80], room: 310 }), fit(3, true, false));
  assert.deepEqual(headLineFit({ ...base, chips: [85, 95, 80], room: 370 }), fit(3, false, false));
  assert.deepEqual(headLineFit({ ...base, chips: [85, 95, 80], room: 290 }), fit(3, false, false));
  // one condition (71): the counters go first, down to «ещё 3» alone, before anything folds
  assert.deepEqual(headLineFit({ ...base, room: 205, conds: [71] }), fit(0, true, false));
  assert.deepEqual(headLineFit({ ...base, room: 260, conds: [71] }), fit(1, true, false));
  // four conditions do not fit even with the counters behind «ещё 3»: they fold into «состояния: 4», and the room that frees
  // goes back to the counters
  assert.deepEqual(headLineFit({ ...base, room: 205, conds: [71, 80, 90, 77] }), fit(0, true, true));
  assert.deepEqual(headLineFit({ ...base, room: 260, conds: [71, 80, 90, 77] }), fit(1, true, true));
  // death saves (120) never fold: the counters yield first («ещё 3» + death saves + «+» = 207)
  assert.deepEqual(headLineFit({ ...base, room: 210, death: 120, deathBare: 60 }), fit(0, true, false));
  // no counters at all: nothing goes behind «ещё»
  assert.deepEqual(headLineFit({ ...base, chips: [], total: 0, room: 120, conds: [71] }), fit(0, true, false));
});

test('at 0 hit points the death saves keep the line of «Защита» and the rest yields after the ruled order, never a fourth line (acc2)', () => {
  // Илья at 1300 and 1600 (the dock 440 wide): 193 px after «Защита», three counters, death saves 160 (90 without the word)
  const ilya = { chips: [144, 168, 112], total: 3, min: 54, gap: 6, more: 50, death: 160, deathBare: 90, conds: [], fold: 96, add: 86, addMini: 24, room: 193 };
  // «ещё 3» (50) + death saves + «+» need 252: «ещё 3» leaves the line, the death saves and «+» stay (190)
  assert.deepEqual(headLineFit(ilya), { chips: 0, compact: true, fold: false, more: false, bare: false, add: true });
  // a wider line keeps «ещё 3» beside them
  assert.deepEqual(headLineFit({ ...ilya, room: 260 }), { chips: 0, compact: true, fold: false, more: true, bare: false, add: true });
  // with a condition (folded, 96) nothing but the marks and «состояния: 1» fits: the word «Спасброски» goes, then «+»
  // (its picker stays in the popover of «состояния: 1»)
  assert.deepEqual(headLineFit({ ...ilya, conds: [90] }), { chips: 0, compact: true, fold: true, more: false, bare: true, add: false });
  // without counters there is no «ещё» to drop
  assert.deepEqual(headLineFit({ ...ilya, chips: [], total: 0 }), { chips: 0, compact: true, fold: false, more: true, bare: false, add: true });
  // every form tried: the narrowest is the answer
  assert.deepEqual(headLineFit({ ...ilya, room: 40, conds: [90] }), { chips: 0, compact: true, fold: true, more: false, bare: true, add: false });
});

test('the head keeps one line after «Защита» with a condition, and with four of them folds them into «состояния: 4», which opens them all (A10 C1)', () => {
  const cond = (id) => ({ id, n: null, rounds: null });
  const b = opened({ vitals: { hp: 7, hpMax: 7, hpTemp: 0, counters: pinnedCounters(3) }, conditions: [cond('poisoned')], deathSaves: { ok: 0, fail: 0 } });
  const rect = (left, width) => () => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 });
  const lay = () => {
    const row = drawer(b).querySelector('.sheet-row2');
    row.getBoundingClientRect = rect(862, 417);
    row.querySelector('.sheet-def').getBoundingClientRect = rect(992, 76);
    for (const c of row.querySelectorAll('.sheet-ce')) c.getBoundingClientRect = rect(0, 70);
    row.querySelector('.sheet-more').getBoundingClientRect = rect(0, 50);
    for (const c of row.querySelectorAll('.sheet-cond')) c.getBoundingClientRect = rect(0, 75);
    row.querySelector('.sheet-cond-fold').getBoundingClientRect = rect(0, 96);
    row.querySelector('.sheet-cond-add').getBoundingClientRect = rect(0, 86);
    row.querySelector('.sheet-cond-mini').getBoundingClientRect = rect(0, 25);
    b.app.ctx.ui.shell.relayout();
    dom.flush();
  };
  const shown = (sel) => drawer(b).querySelectorAll(sel).filter((x) => !x.classList.contains('sheet-out'));
  lay();
  // 205 after «Защита»: «ещё 3» (50) + «Отравлен» (6 + 75) + «+» (6 + 25) = 162; one chip more would need 222
  assert.equal(shown('.sheet-ce').length, 0);
  assert.equal(text(shown('.sheet-more')[0]), 'ещё 3');
  assert.deepEqual(shown('.sheet-cond').map(text), ['Отравлен']);
  assert.equal(shown('.sheet-cond-add').length, 0);
  assert.equal(shown('.sheet-cond-mini')[0].getAttribute('aria-label'), 'Добавить состояние');
  assert.equal(shown('.sheet-cond-fold').length, 0);
  b.delta({ chars: [sheet('yuli', 'Юлий', { rev: 2, vitals: { hp: 7, hpMax: 7, hpTemp: 0, counters: pinnedCounters(3) }, conditions: ['poisoned', 'prone', 'blinded', 'deafened'].map(cond), deathSaves: { ok: 0, fail: 0 } })] });
  lay();
  // the four (4 × 81 = 324) cannot stand: they fold into «состояния: 4» (96) beside «ещё 3»
  assert.equal(shown('.sheet-cond').length, 0);
  assert.equal(text(shown('.sheet-cond-fold')[0]), 'состояния: 4');
  assert.equal(shown('.sheet-ce').length, 0);
  assert.equal(text(shown('.sheet-more')[0]), 'ещё 3');
  click(shown('.sheet-cond-fold')[0]);
  dom.flush();
  assert.deepEqual(popBox(b).querySelectorAll('.sheet-cond-row').map(text), ['Отравлен', 'Сбит с ног', 'Ослеплён', 'Оглох']);
  assert.ok(byText(popBox(b), 'button', '+ состояние'));
});

test('a sheet without counters on the panel fits its head too: at 0 hit points «+ состояние» becomes «+» beside the death saves (acc2)', () => {
  const b = opened({ vitals: { hp: 0, hpMax: 0, hpTemp: 0, counters: [] }, conditions: [], deathSaves: { ok: 0, fail: 0 } });
  const rect = (left, width) => () => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 });
  const row = drawer(b).querySelector('.sheet-row2');
  assert.equal(row.querySelector('.sheet-ces'), null);
  // Карл on the GM page at 1300: «Защита 0» ends at 1061, the line at 1267; death saves 160 and «+ состояние» 86 do not fit
  row.getBoundingClientRect = rect(863, 404);
  row.querySelector('.sheet-def').getBoundingClientRect = rect(992, 69);
  row.querySelector('.sheet-death').getBoundingClientRect = rect(0, 160);
  row.querySelector('.sheet-death .death-word').getBoundingClientRect = rect(0, 66);
  row.querySelector('.sheet-cond-add').getBoundingClientRect = rect(0, 86);
  row.querySelector('.sheet-cond-mini').getBoundingClientRect = rect(0, 24);
  b.app.ctx.ui.shell.relayout();
  dom.flush();
  const shown = (sel) => drawer(b).querySelectorAll(sel).filter((x) => !x.classList.contains('sheet-out'));
  assert.equal(shown('.sheet-cond-add').length, 0);
  assert.equal(shown('.sheet-cond-mini').length, 1);
  assert.equal(shown('.sheet-death .death-word').length, 1);
});

test('the box of counters is as wide as what it shows: no gap opens between «ещё N» and the condition after it, nor before «+» (acc2)', async () => {
  const cond = (id) => ({ id, n: null, rounds: null });
  const b = opened({ vitals: { hp: 7, hpMax: 7, hpTemp: 0, counters: pinnedCounters(3) }, conditions: [cond('blinded')], deathSaves: { ok: 0, fail: 0 } });
  const rect = (left, width) => () => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 });
  const lay = (rowWidth) => {
    const row = drawer(b).querySelector('.sheet-row2');
    row.getBoundingClientRect = rect(862, rowWidth);
    row.querySelector('.sheet-def').getBoundingClientRect = rect(992, 76);
    row.querySelectorAll('.sheet-ce').forEach((c, i) => (c.getBoundingClientRect = rect(0, [60, 70, 80][i])));
    row.querySelector('.sheet-more').getBoundingClientRect = rect(0, 50);
    for (const c of row.querySelectorAll('.sheet-cond')) c.getBoundingClientRect = rect(0, 75);
    row.querySelector('.sheet-cond-fold').getBoundingClientRect = rect(0, 96);
    row.querySelector('.sheet-cond-add').getBoundingClientRect = rect(0, 86);
    row.querySelector('.sheet-cond-mini').getBoundingClientRect = rect(0, 25);
    b.app.ctx.ui.shell.relayout();
    dom.flush();
  };
  const ces = () => drawer(b).querySelector('.sheet-ces');
  // 205 after «Защита»: «ещё 3» alone in the box, then «Ослеплён» and «+»; the box is 50 wide, not the line's rest
  lay(417);
  lay(417);
  assert.equal(ces().style.flexBasis, '50px');
  // 400 after «Защита»: the three chips at their own widths (60 + 70 + 80 and two gaps), then the condition and «+ состояние»
  lay(612);
  lay(612);
  assert.equal(ces().style.flexBasis, '222px');
  // the box never grows into the free room of its line
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../table.css', import.meta.url), 'utf8');
  assert.match(css, /\.sheet-ces \{[^}]*flex: 0 1 0;/);
});

test('death saves never fold: at 0 hit points they stand whole and the counters go behind «ещё N» (A10 C1)', () => {
  const b = opened({ vitals: { hp: 0, hpMax: 7, hpTemp: 0, counters: pinnedCounters(3) }, conditions: [], deathSaves: { ok: 1, fail: 0 } });
  const rect = (left, width) => () => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 });
  const row = drawer(b).querySelector('.sheet-row2');
  // 210 after «Защита»: «ещё 3» (50) + death saves (6 + 120) + «+» (6 + 25) = 207
  row.getBoundingClientRect = rect(862, 422);
  row.querySelector('.sheet-def').getBoundingClientRect = rect(992, 76);
  for (const c of row.querySelectorAll('.sheet-ce')) c.getBoundingClientRect = rect(0, 70);
  row.querySelector('.sheet-more').getBoundingClientRect = rect(0, 50);
  row.querySelector('.sheet-death').getBoundingClientRect = rect(0, 120);
  row.querySelector('.sheet-cond-add').getBoundingClientRect = rect(0, 86);
  row.querySelector('.sheet-cond-mini').getBoundingClientRect = rect(0, 25);
  b.app.ctx.ui.shell.relayout();
  dom.flush();
  const shown = (sel) => drawer(b).querySelectorAll(sel).filter((x) => !x.classList.contains('sheet-out'));
  assert.equal(shown('.sheet-death').length, 1);
  assert.equal(shown('.sheet-ce').length, 0);
  assert.equal(text(shown('.sheet-more')[0]), 'ещё 3');
});

test('Илья at 0 of 7 hit points at 1300 and 1600: the death saves and «+» stay on the line of «Защита», «ещё 3» leaves it; with a condition the word «Спасброски» and «+» go too (acc2)', () => {
  const cond = (id) => ({ id, n: null, rounds: null });
  const vitals = { hp: 0, hpMax: 7, hpTemp: 0, counters: pinnedCounters(3) };
  const b = opened({ vitals, conditions: [], deathSaves: { ok: 0, fail: 0 } });
  const rect = (left, width) => () => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 });
  // the numbers measured on the player page: the line 863–1267, «Защита» ends at 1068 (193 px after it)
  const lay = () => {
    const row = drawer(b).querySelector('.sheet-row2');
    row.getBoundingClientRect = rect(863, 404);
    row.querySelector('.sheet-def').getBoundingClientRect = rect(992, 76);
    row.querySelectorAll('.sheet-ce').forEach((c, i) => (c.getBoundingClientRect = rect(0, [144, 168, 112][i])));
    row.querySelector('.sheet-more').getBoundingClientRect = rect(0, 50);
    const death = row.querySelector('.sheet-death');
    const word = death.querySelector('.death-word');
    // the chip is 160 with its word (66 and a 4 px gap), 90 without
    death.getBoundingClientRect = rect(0, word.classList.contains('sheet-out') ? 90 : 160);
    word.getBoundingClientRect = rect(0, 66);
    for (const c of row.querySelectorAll('.sheet-cond')) c.getBoundingClientRect = rect(0, 90);
    const fold = row.querySelector('.sheet-cond-fold');
    if (fold) fold.getBoundingClientRect = rect(0, 96);
    row.querySelector('.sheet-cond-add').getBoundingClientRect = rect(0, 86);
    row.querySelector('.sheet-cond-mini').getBoundingClientRect = rect(0, 24);
    b.app.ctx.ui.shell.relayout();
    dom.flush();
  };
  const shown = (sel) => drawer(b).querySelectorAll(sel).filter((x) => !x.classList.contains('sheet-out'));
  lay();
  lay();
  assert.equal(shown('.sheet-death').length, 1);
  assert.equal(shown('.sheet-death .death-word').length, 1);
  assert.equal(shown('.sheet-ce').length, 0);
  assert.equal(shown('.sheet-more').length, 0);
  // the empty box of counters takes no gap of its own
  assert.ok(drawer(b).querySelector('.sheet-ces').classList.contains('sheet-ces-empty'));
  assert.equal(shown('.sheet-cond-mini').length, 1);
  assert.equal(shown('.sheet-cond-add').length, 0);
  b.delta({ chars: [sheet('yuli', 'Юлий', { rev: 2, vitals, conditions: [cond('unconscious')], deathSaves: { ok: 0, fail: 0 } })] });
  lay();
  lay();
  assert.equal(shown('.sheet-death').length, 1);
  assert.equal(shown('.sheet-death .death-word').length, 0);
  assert.equal(shown('.sheet-death .death-mark').length, 6);
  assert.equal(text(shown('.sheet-cond-fold')[0]), 'состояния: 1');
  assert.equal(shown('.sheet-cond-mini').length + shown('.sheet-cond-add').length, 0);
  assert.equal(shown('.sheet-more').length, 0);
  // «+ состояние» stays in the popover of «состояния: 1»
  click(shown('.sheet-cond-fold')[0]);
  dom.flush();
  assert.ok(byText(popBox(b), 'button', '+ состояние'));
});

test('«ещё N» opens the list of every counter, pinned or not, with minus, the number and plus; a second press closes it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const counters = [...pinnedCounters(5), { id: 'u', name: 'Не на панели', cur: 1, max: null, pinned: false }];
  const b = opened({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters } });
  const more = () => drawer(b).querySelector('.sheet-more');
  assert.equal(text(more()), 'ещё 2');
  click(more());
  dom.flush();
  const rows = () => popBox(b).querySelectorAll('.vit-lrow');
  assert.equal(rows().length, 6);
  assert.deepEqual(rows().map((r) => text(r.querySelector('.vit-lname'))), ['Очень длинное название счётчика для проверки', 'С1', 'С2', 'С3', 'С4', 'Не на панели']);
  click(rows()[5].querySelector('[aria-label="Прибавить: Не на панели"]'));
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch').at(-1).set, { counters: [{ op: 'set', id: 'u', cur: 2, was: 1 }] });
  await settle();
  // the list follows the values while it is open
  assert.match(text(rows()[5]), /2/);
  click(rows()[1].querySelector('.mid'));
  dom.flush();
  assert.ok(popBox(b).querySelector('.npop'), 'the number opens the number popover');
  click(more());
  dom.flush();
  assert.equal(rows().length, 6, 'from the number popover the chip brings the list back');
  click(more());
  dom.flush();
  assert.equal(popBox(b).hidden, true);
});

test('the sheets opened again after a lock: the player\'s sheet is in «Игра», not back in «Правка»', () => {
  const b = opened();
  edit(b);
  b.socket.fire('settings', { ...DEFAULT_SWITCHES, lockSheets: true });
  dom.flush();
  b.socket.fire('settings', { ...DEFAULT_SWITCHES, lockSheets: false });
  dom.flush();
  assert.equal(modeButton(b, 'Игра').getAttribute('aria-pressed'), 'true');
  assert.equal(drawer(b).querySelectorAll('input').length, 0);
});

test('on a phone the field typed into is brought over the keyboard; a row that rolls stays under the finger, or its press would be lost', (t) => {
  const was = globalThis.matchMedia;
  globalThis.matchMedia = (query) => ({ matches: /max-width: 760px/.test(query), media: query, addEventListener() {}, removeEventListener() {} });
  t.after(() => { globalThis.matchMedia = was; });
  const b = opened();
  const moved = [];
  const watch = (el) => { el.scrollIntoView = () => moved.push(el.tagName); el.focus(); };
  watch(drawer(b).querySelector('.rr'));
  assert.deepEqual(moved, []);
  edit(b);
  watch(drawer(b).querySelector('.sheet-body input'));
  assert.deepEqual(moved, ['INPUT']);
});
