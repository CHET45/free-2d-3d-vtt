// engine/shell/dock.test.mjs
import { dom, click } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { createDock } = await import('./dock.ts');

beforeEach(() => dom.reset());

function bench(room = { stage: 1920, hud: 856 }, stored = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const widths = {};
  const floats = stored.floats ?? {};
  const floating = stored.floating ?? [];
  let changes = 0;
  const dock = createDock({ host, room: () => room, widths, floats, floating, changed: () => changes++ });
  return { host, dock, widths, floats, floating, changes: () => changes, room };
}
const tabButton = (b, label) => [...b.dock.root.querySelectorAll('.sh-tab')].find((x) => x.textContent.includes(label));

test('a new dock is hidden and takes no width', () => {
  const b = bench();
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  assert.equal(b.dock.root.hidden, true);
  assert.equal(b.dock.current(), null);
  assert.equal(b.dock.width(), 0);
});

test('show opens the tab at its base width and tells its listeners', () => {
  const b = bench();
  const sheet = b.dock.addTab({ id: 'sheet', label: 'Лист' });
  const wide = b.dock.addTab({ id: 'wide', label: 'Широкая', width: 600 });
  const seen = [];
  sheet.onShow(() => seen.push('sheet+'));
  sheet.onHide(() => seen.push('sheet-'));
  wide.onShow(() => seen.push('wide+'));
  b.dock.show('sheet');
  assert.equal(b.dock.root.hidden, false);
  assert.equal(b.dock.width(), 440);
  assert.equal(sheet.body.hidden, false);
  assert.equal(wide.body.hidden, true);
  assert.equal(sheet.visible(), true);
  b.dock.show('wide');
  assert.equal(b.dock.width(), 600);
  assert.deepEqual(seen, ['sheet+', 'sheet-', 'wide+']);
});

test('toggle hides the tab that is shown and shows another', () => {
  const b = bench();
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.addTab({ id: 'other', label: 'Другая' });
  b.dock.toggle('sheet');
  assert.equal(b.dock.current(), 'sheet');
  b.dock.toggle('other');
  assert.equal(b.dock.current(), 'other');
  b.dock.toggle('other');
  assert.equal(b.dock.current(), null);
  assert.equal(b.dock.root.hidden, true);
});

test('a click on a tab button shows that tab, the close button hides the dock', () => {
  const b = bench();
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.addTab({ id: 'other', label: 'Другая' });
  b.dock.show('sheet');
  click(tabButton(b, 'Другая'));
  assert.equal(b.dock.current(), 'other');
  assert.equal(tabButton(b, 'Другая').getAttribute('aria-selected'), 'true');
  click(b.dock.root.querySelector('[data-act="hide"]'));
  assert.equal(b.dock.current(), null);
});

test('a remembered width is used and clamped to what the stage allows', () => {
  const b = bench({ stage: 1600, hud: 856 });
  b.widths.sheet = 1400;
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.show('sheet');
  assert.equal(b.dock.width(), 710);
  b.room.stage = 1300;
  b.dock.fit();
  assert.equal(b.dock.width(), 440);
});

test('the base width button forgets the remembered width', () => {
  const b = bench();
  b.widths.sheet = 700;
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.show('sheet');
  assert.equal(b.dock.width(), 700);
  click(b.dock.root.querySelector('[data-act="base"]'));
  assert.equal(b.dock.width(), 440);
  assert.equal('sheet' in b.widths, false);
});

test('a floated tab leaves the dock for its own window and comes back', () => {
  const b = bench();
  const sheet = b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.show('sheet');
  b.dock.float('sheet');
  assert.equal(b.dock.floating('sheet'), true);
  assert.equal(b.dock.current(), null);
  assert.equal(b.dock.width(), 0);
  const win = b.host.querySelector('.sh-float');
  assert.ok(win.contains(sheet.body));
  assert.equal(sheet.visible(), true);
  assert.ok(b.floats.sheet);
  b.dock.toggle('sheet');
  assert.equal(sheet.visible(), false);
  b.dock.toggle('sheet');
  assert.equal(sheet.visible(), true);
  b.dock.unfloat('sheet');
  assert.equal(b.dock.floating('sheet'), false);
  assert.equal(b.dock.current(), 'sheet');
  assert.ok(b.dock.root.contains(sheet.body));
  assert.equal(b.host.querySelector('.sh-float'), null);
});

test('a window opened for the first time is no higher than the stage', () => {
  const low = bench({ stage: 984, hud: 700, height: 615 });
  low.dock.addTab({ id: 'sheet', label: 'Лист' });
  low.dock.float('sheet');
  assert.ok(low.floats.sheet.y + low.floats.sheet.h <= 615);
  const high = bench({ stage: 1920, hud: 700, height: 1000 });
  high.dock.addTab({ id: 'sheet', label: 'Лист' });
  high.dock.float('sheet');
  assert.equal(high.floats.sheet.h, 560);
});

test('a stored window far off the stage is pulled back when the tab floats', () => {
  const b = bench({ stage: 1920, hud: 856, height: 1000 });
  b.floats.sheet = { x: 5000, y: 5000, w: 480, h: 600 };
  b.floats.left = { x: -5000, y: -30, w: 400, h: 300 };
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.addTab({ id: 'left', label: 'Слева' });
  b.dock.float('sheet');
  b.dock.float('left');
  // at least 80 px of the title bar stay on the stage, the bar never below height - 40
  assert.deepEqual(b.floats.sheet, { x: 1840, y: 960, w: 480, h: 600 });
  assert.deepEqual(b.floats.left, { x: -320, y: 0, w: 400, h: 300 });
  const win = b.host.querySelector('.sh-float[data-tab="sheet"]');
  assert.equal(win.style.left, '1840px');
  assert.equal(win.style.top, '960px');
});

test('fit pulls a floating window back after the stage shrinks', () => {
  const b = bench({ stage: 1920, hud: 856, height: 1000 });
  b.floats.sheet = { x: 1700, y: 900, w: 480, h: 600 };
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.float('sheet');
  assert.deepEqual(b.floats.sheet, { x: 1700, y: 900, w: 480, h: 600 });
  b.room.stage = 1200;
  b.room.height = 700;
  const before = b.changes();
  b.dock.fit();
  assert.deepEqual(b.floats.sheet, { x: 1120, y: 660, w: 480, h: 600 });
  assert.equal(b.host.querySelector('.sh-float').style.left, '1120px');
  assert.ok(b.changes() > before);
});

test('without a known height only the sides of the stage hold a window', () => {
  const b = bench();
  b.floats.sheet = { x: 100, y: 5000, w: 480, h: 600 };
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.float('sheet');
  assert.deepEqual(b.floats.sheet, { x: 100, y: 5000, w: 480, h: 600 });
});

test('badges show on the tab button', () => {
  const b = bench();
  const t = b.dock.addTab({ id: 'sheet', label: 'Лист' });
  t.setBadge('3');
  assert.equal(tabButton(b, 'Лист').querySelector('.sh-badge').textContent, '3');
  assert.equal(tabButton(b, 'Лист').getAttribute('aria-label'), 'Лист, 3');
  t.setBadge('');
  assert.equal(tabButton(b, 'Лист').querySelector('.sh-badge').hidden, true);
});

test('the dock remembers which tabs float, and such a tab comes back floating with its window closed', () => {
  const b = bench();
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.float('sheet');
  assert.deepEqual(b.floating, ['sheet']);
  b.dock.unfloat('sheet');
  assert.deepEqual(b.floating, []);
  b.dock.float('sheet');

  // the next page load hands the same records to a new dock
  const again = bench({ stage: 1920, hud: 856 }, { floats: b.floats, floating: b.floating });
  const sheet = again.dock.addTab({ id: 'sheet', label: 'Лист' });
  assert.equal(again.dock.floating('sheet'), true);
  assert.equal(sheet.visible(), false);
  const win = again.host.querySelector('.sh-float[data-tab="sheet"]');
  assert.equal(win.hidden, true);
  assert.equal(again.dock.current(), null);
  again.dock.toggle('sheet');
  assert.equal(win.hidden, false);
  assert.equal(sheet.visible(), true);
  assert.equal(win.style.left, `${b.floats.sheet.x}px`);
});

test('tabs are drawn by their order, then by registration; a tab without an order comes last', () => {
  const b = bench();
  b.dock.addTab({ id: 'gm', label: 'Консоль', order: 30 });
  b.dock.addTab({ id: 'extra', label: 'Прочее' });
  b.dock.addTab({ id: 'sheet', label: 'Лист', order: 0 });
  b.dock.addTab({ id: 'chat', label: 'Журнал', order: 20 });
  b.dock.addTab({ id: 'rec', label: 'Записи', order: 10 });
  b.dock.addTab({ id: 'more', label: 'Ещё', order: 20 });
  const labels = [...b.dock.root.querySelectorAll('.sh-tab')].map((x) => x.textContent);
  assert.deepEqual(labels, ['Лист', 'Записи', 'Журнал', 'Ещё', 'Консоль', 'Прочее']);
});

test('the head carries the mockup\'s icons and titles, and no button for a browser window', () => {
  const b = bench();
  const head = b.dock.root.querySelector('.sh-dock-head');
  const acts = [...head.querySelectorAll('[data-act]')];
  assert.deepEqual(
    acts.map((x) => [x.dataset.act, x.title, x.querySelector('use').getAttribute('href')]),
    [
      ['base', 'Обычная ширина', '#sh-i-def'],
      ['float', 'Отцепить в плавающее окно или вернуть к краю', '#sh-i-float'],
      ['hide', 'Скрыть (Esc)', '#sh-i-x'],
    ],
  );
  assert.ok(acts.every((x) => x.classList.contains('sh-ib')));
  assert.equal(head.querySelector('use[href="#sh-i-pop"]'), null);
});

/** Drags the left edge of the dock by `dx` px with the fake pointer; the window's listeners are stood in for. */
function dragEdge(b, dx) {
  const heard = {};
  globalThis.addEventListener = (t, fn) => ((heard[t] ??= []).push(fn));
  globalThis.removeEventListener = (t, fn) => (heard[t] = (heard[t] ?? []).filter((f) => f !== fn));
  try {
    const edge = b.dock.root.querySelector('.sh-rz-w');
    edge.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, clientX: 800, clientY: 300 }));
    for (const fn of heard.pointermove ?? []) fn({ clientX: 800 + dx, clientY: 300 });
    for (const fn of [...(heard.pointerup ?? [])]) fn({});
  } finally {
    delete globalThis.addEventListener;
    delete globalThis.removeEventListener;
  }
}

test('a drag of the edge stores the width the dock has after clamping, not the wish', () => {
  const b = bench({ stage: 1300, hud: 860 });
  b.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.dock.show('sheet');
  assert.equal(b.dock.width(), 440);
  dragEdge(b, -460);
  assert.equal(b.dock.width(), 440);
  assert.equal(b.widths.sheet, 440);
  dragEdge(b, 60);
  assert.equal(b.dock.width(), 380);
  assert.equal(b.widths.sheet, 380);
});

test('the edge says when the dock cannot be widened beyond its base', () => {
  const b = bench({ stage: 1300, hud: 860 });
  b.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  b.dock.show('gm');
  const edge = b.dock.root.querySelector('.sh-rz-w');
  assert.equal(edge.classList.contains('sh-rz-fixed'), true);
  b.room.stage = 2000;
  b.dock.fit();
  assert.equal(edge.classList.contains('sh-rz-fixed'), false);
});
