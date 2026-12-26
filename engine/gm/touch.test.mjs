// The GM's page on a tablet: the switches that hold Shift and Alt, the strip of a mode, the rows of the figurine's menu and
// the dock that steps aside. The real table, panel and input arbiter on a fake socket.

import { dom, click } from '../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { render } from 'lit-html';
import { afterEach, beforeEach, test } from 'node:test';

const { createInputCore } = await import('../input-core.ts');
const { chosenOf, createFigureGroup } = await import('./table/figure-group.ts');
const { mountTouch } = await import('./touch.ts');

const TABLET = { finger: true, phone: false };
const before = globalThis.matchMedia;
let device = TABLET;
let changed = [];

beforeEach(() => {
  dom.reset();
  device = TABLET;
  changed = [];
  globalThis.matchMedia = (q) => ({
    get matches() { return q === '(pointer: coarse)' ? device.finger : device.phone; },
    addEventListener: (_, fn) => changed.push(fn), removeEventListener() {},
  });
});
afterEach(() => { globalThis.matchMedia = before; });

function bench(cells = ['place-token', 'ruler']) {
  const b = tableBench({ role: 'gm', name: '' });
  b.input = createInputCore();
  Object.assign(b.app.ctx.input, b.input);
  const { shell } = b.app.ctx.ui;
  shell.dock.addTab({ id: 'console', label: 'Консоль', icon: 'crown', order: 0, mount() {} });
  b.group = createFigureGroup(b.table, () => {});
  b.off = mountTouch(b.table, { cells });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('gob', 'Гоблин', { unique: false })], tokens: ['a', 'b', 'c'].map((id) => token(id, 'gob', { ry: 0 })) }));
  b.socket.answer('token:move', () => ({ ok: true }));
  b.dock = shell.dock;
  b.chosen = chosenOf(b.table);
  b.strip = () => {
    dom.flush();
    const el = b.hud.querySelector('.sh-options');
    return el.hidden ? [] : [...el.querySelectorAll('button')].map((x) => x.textContent.trim());
  };
  b.press = (label) => (dom.flush(), click([...b.hud.querySelectorAll('.sh-options button')].find((x) => x.textContent.trim() === label)));
  b.rows = () => {
    click([...b.hud.querySelectorAll('.sh-buttons button')].find((x) => x.getAttribute('aria-label') === 'Инструменты'));
    const rows = [...b.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]')];
    return { labels: rows.map((x) => x.textContent.trim()), take: (label) => click(rows.find((x) => x.textContent.includes(label))) };
  };
  b.menu = (id) => {
    const at = document.createElement('div');
    let closed = 0;
    render(b.table.slots.figurineRows(id, { close: () => closed++ }), at);
    return { text: at.textContent, press: (label) => click([...at.querySelectorAll('button')].find((x) => x.textContent.includes(label) || x.getAttribute('aria-label') === label)), closed: () => closed };
  };
  return b;
}

test('neither a page with a mouse nor a phone gets the switches or the rows', () => {
  for (const d of [{ finger: false, phone: false }, { finger: true, phone: true }]) {
    dom.reset();
    device = d;
    const b = bench();
    assert.doesNotMatch(b.rows().labels.join(), /Несколько|Мимо/);
    assert.doesNotMatch(b.menu('a').text, /Повернуть|Выбрать ещё/);
    b.input.enter({ id: 'place-token' });
    assert.deepEqual(b.strip(), []);
  }
});

test('on a phone the console leaves the scene to the tools of a level, and to nothing else', () => {
  device = { finger: true, phone: true };
  const b = bench();
  b.dock.show('console');
  b.input.enter({ id: 'place-token' });
  assert.equal(b.dock.current(), 'console');
  b.input.enter({ id: 'level-entry' });
  assert.equal(b.dock.current(), null);
  assert.deepEqual(b.strip(), ['Отмена'], 'there is no Esc on a phone');
  b.press('Отмена');
  assert.equal(b.input.mode(), null);
  assert.equal(b.dock.current(), 'console');
});

test('«Несколько фигурок» holds the Shift, counts, and lets it go with «Готово»; the dock steps aside meanwhile', () => {
  const b = bench();
  b.dock.show('console');
  b.rows().take('Несколько');
  assert.equal(b.input.kept('shift'), true);
  assert.equal(b.dock.current(), null);
  assert.deepEqual(b.strip(), ['Готово']);
  b.group.add(['a', 'b']);
  assert.deepEqual(b.strip(), ['Действия', 'Готово']);
  assert.match(b.hud.querySelector('.sh-options').textContent, /Выбрано фигурок: 2/);
  b.press('Готово');
  assert.equal(b.input.kept('shift'), false);
  assert.equal(b.dock.current(), 'console');
  assert.deepEqual(b.chosen.ids(), ['a', 'b'], 'those chosen stay chosen');
});

test('the aim of an ability has the scene to itself; the dock comes back after it', () => {
  const b = bench();
  b.dock.show('console');
  b.input.enter({ id: 'aim' });
  assert.equal(b.dock.current(), null);
  assert.deepEqual(b.strip(), [], 'the aim has buttons of its own');
  b.input.leave('aim');
  assert.equal(b.dock.current(), 'console');
});

test('the console opened by hand, or a mode taken up, ends the choosing', () => {
  const b = bench();
  b.rows().take('Несколько');
  b.dock.show('console');
  assert.equal(b.input.kept('shift'), false);
  assert.equal(b.dock.current(), 'console');
  b.dock.hide();
  b.rows().take('Несколько');
  b.input.enter({ id: 'ruler' });
  assert.equal(b.input.kept('shift'), false);
  assert.deepEqual(b.strip(), ['Мимо клеток', 'Убрать точку', 'Готово']);
});

test('placing: «Ставить ещё» is the Shift, the way out is «Отмена» until more are to stand; the next placing starts with one', () => {
  const b = bench();
  b.dock.show('console');
  b.input.enter({ id: 'place-token' });
  assert.equal(b.dock.current(), null);
  assert.deepEqual(b.strip(), ['Ставить ещё', 'Мимо клеток', 'Отмена']);
  b.press('Ставить ещё');
  assert.equal(b.input.kept('shift'), true);
  assert.deepEqual(b.strip(), ['Ставить ещё', 'Мимо клеток', 'Готово']);
  b.press('Готово');
  assert.equal(b.input.mode(), null);
  assert.equal(b.dock.current(), 'console');
  b.input.enter({ id: 'map-wall' });
  assert.equal(b.dock.current(), null, 'the walls of a map are drawn on the whole of it');
  b.press('Готово');
  assert.equal(b.dock.current(), 'console');
  b.input.enter({ id: 'level-entry' });
  assert.equal(b.dock.current(), null, 'so is the entrance of a level pointed at');
  b.press('Отмена');
  assert.equal(b.dock.current(), 'console');
  b.input.enter({ id: 'place-token' });
  assert.equal(b.input.kept('shift'), false);
  b.press('Мимо клеток');
  assert.equal(b.input.kept('alt'), true);
  b.input.press('Escape');
  assert.equal(b.input.kept('alt'), true, 'a switch of the table: it stays till it is turned off');
});

test('«Готово» presses Escape as often as the mode wants it, and the aim of an ability keeps its own controls', () => {
  const b = bench(null);
  let points = 2;
  b.input.enter({ id: 'ruler', key: (k) => {
    if (k.code === 'Backspace') return points-- > 0;
    if (k.code !== 'Escape' || points === 0) return false;
    points = 0;
    return true;
  } });
  assert.deepEqual(b.strip(), ['Убрать точку', 'Готово'], 'no cells, no switch for them');
  b.press('Убрать точку');
  assert.equal(points, 1);
  b.press('Готово');
  assert.equal(b.input.mode(), null);
  b.input.enter({ id: 'aim' });
  assert.deepEqual(b.strip(), []);
});

test('the menu of a figurine turns it and begins a group with it', async () => {
  const b = bench();
  const m = b.menu('a');
  m.press('Повернуть вправо');
  await settle();
  const sent = b.socket.requests('token:move').at(-1);
  assert.equal(sent.id, 'a');
  assert.ok(Math.abs(sent.ry + Math.PI / 4) < 1e-6, String(sent.ry));
  m.press('Выбрать ещё');
  assert.equal(m.closed(), 1);
  assert.equal(b.table.store.selection(), 'a');
  assert.equal(b.input.kept('shift'), true);
  b.group.add(['a', 'b']);
  assert.doesNotMatch(b.menu('a').text, /Повернуть|Выбрать ещё/, 'the rows of the group are for all');
});

test('a mouse plugged in takes the switches away and lets the kept keys go', () => {
  const b = bench();
  b.rows().take('Мимо');
  assert.equal(b.input.kept('alt'), true);
  device = { finger: false, phone: false };
  for (const fn of changed) fn();
  assert.equal(b.input.kept('alt'), false);
  dom.flush();
  assert.doesNotMatch([...b.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]')].map((x) => x.textContent).join(), /Несколько|Мимо/);
});
