// engine/table/ui/hud-buttons.test.mjs
// The buttons of the bottom panel: the tools menu, the dock buttons, the «⋯» menu.

import { dom, click, FakeEvent } from './fake-html.mjs';
import { snapshot, tableBench } from './bench.mjs';
import { SOURCE_URL } from '../../../shared/source.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { html } from 'lit-html';
import { beforeEach, test } from 'node:test';

beforeEach(() => dom.reset());

const buttons = (b) => b.hud.querySelector('.sh-buttons');
const byLabel = (root, label) => [...root.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === label);

test('the tools button opens a menu with the registered tools and marks the active one', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  let on = false;
  b.table.hudButtons.addTool({ id: 'probe', label: 'Щуп', key: 'P', active: () => on, toggle: () => (on = !on) });
  const tools = byLabel(buttons(b), 'Инструменты');
  click(tools);
  const row = [...b.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]')].find((x) => x.textContent.includes('Щуп'));
  assert.equal(row.getAttribute('aria-checked'), 'false');
  click(row);
  assert.equal(on, true);
  b.table.hudButtons.refresh();
  dom.flush();
  assert.ok(tools.classList.contains('active'));
});

test('a tool taken in the hand closes the menu and shows what it lets choose over the panel', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const on = { pen: false, grid: true };
  const flip = (k) => () => (on[k] = !on[k]);
  b.table.hudButtons.addTool({ id: 'pen', label: 'Перо', active: () => on.pen, toggle: flip('pen'), options: () => html`<button class="ink">Синий</button>` });
  b.table.hudButtons.addTool({ id: 'grid', label: 'Клетки', setting: true, active: () => on.grid, toggle: flip('grid') });
  b.table.hudButtons.refresh();
  dom.flush();
  const tools = byLabel(buttons(b), 'Инструменты');
  const pop = b.app.ctx.ui.shell.pop;
  const strip = b.hud.querySelector('.sh-options');
  const row = (label) => [...b.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]')].find((x) => x.textContent.includes(label));
  assert.equal(tools.classList.contains('active'), false, 'a switch of the table is no tool in the hand');
  assert.equal(strip.hidden, true);
  click(tools);
  click(row('Клетки'));
  assert.equal(pop.isOpen(tools), true, 'the menu stays behind a switch');
  click(row('Перо'));
  assert.equal(pop.isOpen(tools), false);
  assert.equal(strip.hidden, false);
  assert.ok(strip.querySelector('.ink'));
  click([...strip.querySelectorAll('button')].find((x) => x.textContent === 'Готово'));
  assert.deepEqual([on.pen, strip.hidden], [false, true]);
});

test('a dock button toggles its tab', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  b.app.ctx.ui.shell.dock.addTab({ id: 'probe', label: 'Проба' });
  b.table.hudButtons.addDockButton({ tab: 'probe', label: 'Проба', key: 'P', icon: 'book' });
  dom.flush();
  click(byLabel(buttons(b), 'Проба (P)'));
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'probe');
  click(byLabel(buttons(b), 'Проба (P)'));
  assert.equal(b.app.ctx.ui.shell.dock.current(), null);
});

test('the menu changes the size of the panel and switches the clean scene', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  click(byLabel(buttons(b), 'Меню'));
  click([...b.hud.querySelectorAll('.sh-pop button')].find((x) => x.textContent === 'Крупные'));
  assert.equal(b.app.ctx.ui.shell.size(), 'l');
  // the menu stays open on the size, as the mockup's segmented control does
  click([...b.hud.querySelectorAll('.sh-pop button')].find((x) => x.textContent.includes('Чистая сцена')));
  assert.equal(b.app.ctx.ui.shell.clean(), true);
});

test('the tools list the ruler, which follows the switch however it changes', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  click(byLabel(buttons(b), 'Инструменты'));
  const ruler = () => [...b.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]')].find((x) => x.textContent.includes('Линейка'));
  assert.equal(ruler().getAttribute('aria-checked'), 'false');
  click(ruler());
  assert.deepEqual(b.app.toggles.at(-1), ['ruler', true]);
  dom.flush();
  click(byLabel(buttons(b), 'Инструменты'));
  assert.equal(ruler().getAttribute('aria-checked'), 'true');
  // the key R or Escape ends the ruler elsewhere: the menu hears of it through the switch
  b.app.setToggle('ruler', false);
  dom.flush();
  assert.equal(ruler().getAttribute('aria-checked'), 'false');
});

test('the menu opens help', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  click(byLabel(buttons(b), 'Меню'));
  click([...b.hud.querySelectorAll('.sh-pop button')].find((x) => x.textContent.includes('Управление')));
  assert.equal(b.app.helps, 1);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false, 'the menu closes behind the row');
});

test('a press outside closes the open menu, even one a tool stops before it bubbles', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  // what engine/input.ts does when a tool takes the press
  canvas.addEventListener('pointerdown', (e) => e.stopImmediatePropagation(), { capture: true });

  click(byLabel(buttons(b), 'Меню'));
  assert.ok(b.app.ctx.ui.shell.pop.isOpen());
  // a press inside the menu leaves it open
  b.hud.querySelector('.sh-pop button').dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));
  assert.ok(b.app.ctx.ui.shell.pop.isOpen());
  canvas.dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false);
  assert.equal(byLabel(buttons(b), 'Меню').getAttribute('aria-expanded'), 'false');
});

test('Escape closes an open menu and is left to others while none is open', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  assert.equal(b.app.key('Escape'), false);
  click(byLabel(buttons(b), 'Инструменты'));
  assert.equal(b.app.key('Escape'), true);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false);
});

test('the key of a dock button toggles its tab', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  b.app.ctx.ui.shell.dock.addTab({ id: 'probe', label: 'Проба' });
  b.table.hudButtons.addDockButton({ tab: 'probe', label: 'Проба', key: 'P', icon: 'book' });
  assert.equal(b.app.key('KeyP'), true);
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'probe');
  dom.flush();
  assert.ok(byLabel(buttons(b), 'Проба (P)').classList.contains('active'));
});

test('a removed tool leaves the menu', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const drop = b.table.hudButtons.addTool({ id: 'probe', label: 'Щуп', active: () => false, toggle() {} });
  drop();
  dom.flush();
  click(byLabel(buttons(b), 'Инструменты'));
  assert.equal([...b.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]')].some((x) => x.textContent.includes('Щуп')), false);
});

test('the panels stand in the regions of the shell and the left dock is gone', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({}));
  const parent = (cls, region) => b.hud.querySelector(cls).parentNode.classList.contains(region);
  assert.ok(parent('.vitals-host', 'sh-vitals'));
  assert.ok(parent('.hotbar-wrap', 'sh-slots'));
  assert.ok(parent('.aim-host', 'sh-above'));
  assert.ok(parent('.party', 'sh-party'));
  assert.equal(b.hud.querySelector('.dock-left'), null);
});

test('H hides the interface and the button brings it back', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  b.app.key('KeyH');
  assert.equal(b.app.ctx.ui.shell.clean(), true);
  const back = b.hud.querySelector('.sh-unclean');
  assert.ok(back.textContent.includes('Показать интерфейс'));
  click(back);
  assert.equal(b.app.ctx.ui.shell.clean(), false);
});

test('a binding of higher order that takes H keeps the interface', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  b.table.ctx.input.bindKey('KeyH', () => true, -1);
  b.app.key('KeyH');
  assert.equal(b.app.ctx.ui.shell.clean(), false);
});

test('a held key does not flicker: C, a dock key and H ignore the repeats', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const dock = b.app.ctx.ui.shell.dock;
  dock.addTab({ id: 'probe', label: 'Проба' });
  b.table.hudButtons.addDockButton({ tab: 'probe', label: 'Проба', key: 'P', icon: 'book' });
  assert.equal(b.app.key('KeyP'), true);
  assert.equal(dock.current(), 'probe');
  assert.equal(b.app.key('KeyP', { repeat: true }), false);
  assert.equal(b.app.key('KeyC', { repeat: true }), false);
  assert.equal(dock.current(), 'probe');
  assert.equal(b.app.key('KeyH'), true);
  assert.equal(b.app.key('KeyH', { repeat: true }), false);
  assert.equal(b.app.ctx.ui.shell.clean(), true);
});

test('Escape hides the docked panel after a menu, and leaves a floating window open', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const dock = b.app.ctx.ui.shell.dock;
  dock.addTab({ id: 'probe', label: 'Проба' });
  dock.addTab({ id: 'other', label: 'Другая' });
  assert.equal(b.app.key('Escape'), false, 'nothing open: Escape is left to the selection');
  dock.show('probe');
  click(byLabel(buttons(b), 'Меню'));
  assert.equal(b.app.key('Escape'), true);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false, 'the menu closes first');
  assert.equal(dock.current(), 'probe');
  assert.equal(b.app.key('Escape'), true);
  assert.equal(dock.current(), null);
  dock.float('other');
  assert.equal(dock.visible('other'), true);
  assert.equal(b.app.key('Escape'), false);
  assert.equal(dock.visible('other'), true);
  // between the sheet's own Escape (20) and the selection (10)
  assert.ok(b.app.keys.some((k) => k.code === 'Escape' && k.order === 15));
});

// ── The buttons and the menu «⋯» as approved (interface v2 Task 7)

const pop = (b) => b.hud.querySelector('.sh-pops .sh-pop');
const rowOf = (b, words) => [...pop(b).querySelectorAll('button')].find((x) => x.textContent.includes(words));
const iconOf = (el) => [...el.querySelectorAll('use')].map((u) => u.getAttribute('href'));

test('the buttons carry the line icons of the mockup, and labels with key hints for «Крупные»', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const tools = byLabel(buttons(b), 'Инструменты');
  assert.deepEqual(iconOf(tools), ['#sh-i-tools', '#sh-i-down']);
  assert.equal(tools.querySelector('.sh-lbl').textContent, 'Инструменты');
  const sheet = byLabel(buttons(b), 'Лист (C)');
  assert.deepEqual(iconOf(sheet), ['#sh-i-sheet']);
  assert.equal(sheet.querySelector('.sh-lbl').textContent, 'Лист');
  assert.equal(sheet.querySelector('kbd').textContent, 'C');
  const menu = byLabel(buttons(b), 'Меню');
  assert.deepEqual(iconOf(menu), ['#sh-i-menu']);
  assert.equal(menu.title, 'Меню панели');
});

test('dock buttons stand in the order of the mockup whatever registers first; the menu «⋯» stays last', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const dock = b.app.ctx.ui.shell.dock;
  // the table registers «Лист» and «Журнал» itself; the console comes later and still stands after them
  dock.addTab({ id: 'gm', label: 'Консоль' });
  b.table.hudButtons.addDockButton({ tab: 'gm', label: 'Консоль', key: 'G', icon: 'gm', order: 40 });
  dom.flush();
  const labels = buttons(b).querySelectorAll('button').map((x) => x.getAttribute('aria-label'));
  // «Кубики» is the table's own popover button (C2, engine/table/ui/dice-tray.ts)
  assert.deepEqual(labels, ['Кубики', 'Инструменты', 'Лист (C)', 'Записи (J)', 'Журнал (L)', 'Консоль (G)', 'Меню']);
});

test('a dock button is pressed while its tab shows', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const sheet = () => byLabel(buttons(b), 'Лист (C)');
  assert.equal(sheet().getAttribute('aria-pressed'), 'false');
  click(sheet());
  dom.flush();
  assert.equal(sheet().getAttribute('aria-pressed'), 'true');
});

test('the tools menu is the popover with icon rows', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  click(byLabel(buttons(b), 'Инструменты'));
  assert.equal(pop(b).getAttribute('aria-label'), 'Инструменты');
  const ruler = pop(b).querySelector('[role="menuitemcheckbox"]');
  assert.ok(ruler.classList.contains('sh-row'));
  assert.deepEqual(iconOf(ruler), ['#sh-i-ruler']);
  assert.equal(ruler.querySelector('kbd').textContent, 'R');
  // the same button closes it
  click(byLabel(buttons(b), 'Инструменты'));
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false);
});

test('the menu «⋯»: heading, sizes, hint, reset, camera follow, clean scene, help, graphics settings, volume, diagnostic, in this order', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  click(byLabel(buttons(b), 'Меню'));
  assert.equal(pop(b).querySelector('h6').textContent, 'РАЗМЕР ЯЧЕЕК');
  const sizes = pop(b).querySelectorAll('.sh-seg button');
  assert.deepEqual(sizes.map((x) => x.textContent), ['Мелкие', 'Обычные', 'Крупные', 'Обычный', 'Крупнее', 'Самый крупный', 'Русский', 'English']);
  assert.deepEqual(sizes.map((x) => x.getAttribute('aria-pressed')), ['false', 'true', 'false', 'true', 'false', 'false', 'true', 'false']);
  assert.match(pop(b).textContent, /Ширина и высота панели: потяните за её правый, левый или верхний край\./);
  const rows = pop(b).querySelectorAll('.sh-row').map((x) => x.textContent.replace(/\s+/g, ' ').trim());
  assert.deepEqual(rows, ['Вернуть панель как была', 'Камера следует за ходом', 'Чистая сценаH', 'Управление', 'Настройки', 'Громкость', 'Диагностика', 'Исходный код']);
});

test('the size of the interface is chosen in the menu and stays chosen', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const shell = b.app.ctx.ui.shell;
  assert.equal(shell.ui.size(), 'm');
  click(byLabel(buttons(b), 'Меню'));
  const step = (name) => [...pop(b).querySelectorAll('.sh-seg button')].find((x) => x.textContent === name);
  click(step('Самый крупный'));
  assert.equal(shell.ui.size(), 'xl');
  assert.deepEqual(['Обычный', 'Крупнее', 'Самый крупный'].map((x) => step(x).getAttribute('aria-pressed')), ['false', 'false', 'true']);
  click(step('Обычный'));
  assert.equal(shell.ui.size(), 'm');
});

test('«Вернуть панель как была» brings back one row of six cells at «Обычные»', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const shell = b.app.ctx.ui.shell;
  shell.grid.set(3, 11);
  shell.setSize('l');
  click(byLabel(buttons(b), 'Меню'));
  click(rowOf(b, 'Вернуть панель как была'));
  assert.deepEqual([shell.grid.rows(), shell.grid.cols(), shell.size()], [1, 6, 'm']);
  assert.equal(shell.pop.isOpen(), false);
});

test('the camera follow row: off on the GM page by default, on for a player; stored in the layout', () => {
  const player = tableBench();
  player.connect(snapshot({}));
  click(byLabel(buttons(player), 'Меню'));
  const row = () => rowOf(player, 'Камера следует за ходом');
  assert.equal(row().getAttribute('aria-checked'), 'true');
  click(row());
  assert.equal(player.app.ctx.ui.shell.follow(), false);
  assert.equal(row().getAttribute('aria-checked'), 'false');
  dom.reset();
  const gm = tableBench({ role: 'gm', name: '' });
  gm.connect(snapshot({ you: { role: 'gm', name: '' } }));
  click(byLabel(buttons(gm), 'Меню'));
  assert.equal(rowOf(gm, 'Камера следует за ходом').getAttribute('aria-checked'), 'false');
});

test('other parts add rows to the menu «⋯» in their order: the table «Настройки» and «Диагностика» rows after «Управление», then later rows', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  let runs = 0;
  b.table.hudButtons.addMenuItem({ id: 'later', label: 'Позже', order: 30, run: () => runs++ });
  b.table.hudButtons.addMenuItem({ id: 'early', label: 'Раньше', order: -5, run() {} });
  dom.flush();
  click(byLabel(buttons(b), 'Меню'));
  const rows = pop(b).querySelectorAll('.sh-row').map((x) => x.textContent.replace(/\s+/g, ' ').trim());
  assert.deepEqual(rows.slice(3), ['Раньше', 'Управление', 'Настройки', 'Громкость', 'Диагностика', 'Позже', 'Исходный код']);
  click(rowOf(b, 'Позже'));
  assert.equal(runs, 1);
});

test('«Исходный код» opens the project in a tab of its own that cannot reach the table', (t) => {
  const b = tableBench();
  b.connect(snapshot({}));
  const before = window.open;
  t.after(() => { window.open = before; });
  const opened = [];
  window.open = (...a) => { opened.push(a); return null; };
  click(byLabel(buttons(b), 'Меню'));
  click(rowOf(b, 'Исходный код'));
  assert.deepEqual(opened, [[SOURCE_URL, '_blank', 'noopener']]);
});

test('the buttons stand in as many rows as the cells: rows = 2 writes two rows on the panel', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  b.app.ctx.ui.shell.grid.set(2, 6);
  assert.equal(b.app.ctx.ui.shell.hud.root.style.getPropertyValue('--rows'), '2');
  // the fake DOM reads no CSS: the rules that use it are checked in the sheet
  const css = readFileSync(new URL('../../shell/shell.css', import.meta.url), 'utf8');
  assert.match(css, /\.sh-buttons \{ display: grid; grid-auto-flow: column; grid-template-rows: repeat\(var\(--rows, 1\), auto\); gap: \.3em;/);
  // labels and key hints only at «Крупные»; labels the panel gives up, and the chips column, leave the flow unseen and
  // keep their boxes, so the shell measures them without changing the panel first
  assert.ok(css.includes('.sh-hud:not([data-size="l"]) .sh-buttons :is(.sh-lbl, kbd) { display: none; }'));
  assert.ok(css.includes('.sh-hud.sh-nolabels .sh-buttons :is(.sh-lbl, kbd), .sh-hud.sh-nochips .sh-chips { position: absolute; visibility: hidden; pointer-events: none; }'));
  assert.ok(css.includes('font-size: calc(12.5px * var(--hs))'));
  assert.match(css, /\.sh-hud\[data-size="s"\] \{ --hs: \.82; \}/);
  assert.match(css, /\.sh-hud\[data-size="l"\] \{ --hs: 1\.2; \}/);
});

test('a popover button stands by its order among the others («Кубики» at −10 first, before «Инструменты») and opens its own menu in the shell popover', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  let drawn = 0;
  const remove = b.table.hudButtons.addPopButton({ id: 'probe', label: 'Проба', icon: 'tools', order: -5, menu: () => (drawn++, html`<p class="dice-menu">к20</p>`) });
  dom.flush();
  const labels = () => buttons(b).querySelectorAll('button').map((x) => x.getAttribute('aria-label'));
  assert.deepEqual(labels().slice(0, 3), ['Кубики', 'Проба', 'Инструменты']);
  assert.equal(labels().at(-1), 'Меню');
  const dice = byLabel(buttons(b), 'Проба');
  assert.ok(dice.classList.contains('sh-btn'));
  assert.equal(dice.querySelector('.sh-lbl').textContent, 'Проба');
  click(dice);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(dice), true);
  assert.equal(pop(b).getAttribute('aria-label'), 'Проба');
  assert.ok(pop(b).querySelector('.dice-menu'));
  // a repaint keeps the button's element, so the open popover keeps its anchor; refresh draws the menu again
  const before = drawn;
  b.table.hudButtons.refresh();
  dom.flush();
  assert.equal(byLabel(buttons(b), 'Проба'), dice);
  assert.ok(drawn > before);
  // the same button closes it; the remover takes the button away
  click(dice);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false);
  remove();
  dom.flush();
  assert.equal(byLabel(buttons(b), 'Проба'), undefined);
});

test('a button registered later keeps the elements of the others: an open tools menu keeps its anchor', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const tools = byLabel(buttons(b), 'Инструменты');
  click(tools);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(tools), true);
  b.table.hudButtons.addPopButton({ id: 'probe', label: 'Проба', icon: 'tools', order: -5, menu: () => html`<p>к20</p>` });
  dom.flush();
  assert.equal(byLabel(buttons(b), 'Инструменты'), tools);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(tools), true);
});

test('a block of the tools menu («Кто видит») stands after the tool rows, in its order, and leaves with its remover', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const late = b.table.hudButtons.addToolsBlock({ id: 'late', order: 5, render: () => html`<div class="blk-late">Позже</div>` });
  b.table.hudButtons.addToolsBlock({ id: 'sight', render: () => html`<div class="blk-sight"><h6>КТО ВИДИТ</h6></div>` });
  click(byLabel(buttons(b), 'Инструменты'));
  const kids = pop(b).querySelectorAll('.sh-row, .blk-sight, .blk-late').map((x) => x.className.split(' ')[0]);
  assert.equal(kids[0], 'sh-row');
  assert.deepEqual(kids.slice(-2), ['blk-sight', 'blk-late']);
  assert.equal(pop(b).querySelector('.blk-sight h6').textContent, 'КТО ВИДИТ');
  late();
  b.table.hudButtons.refresh();
  dom.flush();
  assert.equal(pop(b).querySelector('.blk-late'), null);
  assert.ok(pop(b).querySelector('.blk-sight'));
});

test('a tool without a row is a strip alone, gives way to a tool with a strip of its own, and names its way out', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const on = { mode: true, pen: false };
  const { hudButtons } = b.table;
  hudButtons.addTool({ id: 'mode', label: 'Полоса', row: false, active: () => on.mode, toggle: () => (on.mode = false), options: () => html`<i class="own"></i>`, done: () => 'Отмена' });
  hudButtons.addTool({ id: 'pen', label: 'Перо', active: () => on.pen, toggle: () => (on.pen = !on.pen), options: () => html`<i class="ink"></i>` });
  dom.flush();
  const strip = b.hud.querySelector('.sh-options');
  const tools = byLabel(buttons(b), 'Инструменты');
  assert.ok(strip.querySelector('.own'));
  click(tools);
  assert.doesNotMatch(b.hud.querySelector('.sh-pop').textContent, /Полоса/);
  click(tools);
  on.pen = true;
  hudButtons.refresh();
  dom.flush();
  assert.deepEqual([strip.querySelector('.own'), !!strip.querySelector('.ink')], [null, true]);
  on.pen = false;
  hudButtons.refresh();
  dom.flush();
  click([...strip.querySelectorAll('button')].find((x) => x.textContent === 'Отмена'));
  assert.deepEqual([on.mode, strip.hidden], [false, true]);
});

test('under a finger the ruler has a strip: «Убрать точку» is Backspace, «Готово» ends it; with a mouse there is none', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const strip = b.hud.querySelector('.sh-options');
  b.app.setToggle('ruler', true);
  dom.flush();
  assert.equal(strip.hidden, true, 'the keys do it');
  b.app.setToggle('ruler', false);
  dom.setMedia('(pointer: coarse)', true);
  b.app.setToggle('ruler', true);
  dom.flush();
  const keys = [];
  b.app.ctx.input.press = (code) => (keys.push(code), true);
  assert.deepEqual([...strip.querySelectorAll('button')].map((x) => x.textContent), ['Убрать точку', 'Готово']);
  click(strip.querySelectorAll('button')[0]);
  assert.deepEqual(keys, ['Backspace']);
  click(strip.querySelectorAll('button')[1]);
  assert.deepEqual(b.app.toggles.at(-1), ['ruler', false]);
});
