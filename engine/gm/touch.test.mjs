// The GM's page on a tablet and on a phone: the switches that hold Shift and Alt, the strip of a mode, the rows of the figurine's menu and
// the dock that steps aside. The real table, panel and input arbiter on a fake socket.

import { dom, click } from '../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { render } from 'lit-html';
import { afterEach, beforeEach, test } from 'node:test';

const { createInputCore } = await import('../input-core.ts');
const { chosenOf, createFigureGroup } = await import('./table/figure-group.ts');
const { mountTouch } = await import('./touch.ts');
const { choosePlace, takePlace } = await import('./table/place-here.ts');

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

test('a page with a mouse gets neither the switches nor the rows, a narrow window of a computer with it', () => {
  for (const phone of [false, true]) {
    dom.reset();
    device = { finger: false, phone };
    const b = bench();
    assert.doesNotMatch(b.rows().labels.join(), /Несколько|Мимо/);
    assert.doesNotMatch(b.menu('a').text, /Повернуть|Выбрать ещё/);
    b.dock.show('console');
    b.input.enter({ id: 'place-token' });
    assert.deepEqual(b.strip(), []);
    assert.equal(b.dock.current(), 'console');
  }
});

test('a tool of several presses says over the panel what it waits for: with the keys on a page with a mouse, without them under a finger', () => {
  for (const finger of [false, true]) {
    dom.reset();
    device = { finger, phone: false };
    const b = bench();
    let said = 'Первый: край двери';
    b.input.enter({ id: 'map-door', step: () => ({ text: said, keys: 'Esc — убрать точку' }) });
    assert.deepEqual(b.strip(), ['Готово'], 'one way out, not two');
    const words = () => (dom.flush(), b.hud.querySelector('.sh-options').textContent);
    assert.match(words(), /Первый: край двери/);
    assert.equal(/Esc/.test(words()), !finger);
    said = 'Второй: другой край двери';
    b.table.hudButtons.refresh();
    assert.match(words(), /Второй: другой край двери/);
    b.press('Готово');
    assert.equal(b.input.mode(), null);
    assert.deepEqual(b.strip(), []);
  }
});

test('on a phone the console covers the scene, so it leaves it to every tool, and there is a way out of each', () => {
  device = { finger: true, phone: true };
  const b = bench();
  assert.match(b.rows().labels.join(), /Несколько/);
  assert.match(b.menu('a').text, /Повернуть/);
  for (const [id, out] of [['place-token', 'Отмена'], ['level-entry', 'Отмена'], ['fog', 'Готово'], ['ruler', 'Готово'], ['map-wall', 'Готово']]) {
    b.dock.show('console');
    b.input.enter({ id });
    assert.equal(b.dock.current(), null, id);
    assert.equal(b.strip().at(-1), out, `${id}: there is no Esc on a phone`);
    b.press(out);
    assert.equal(b.input.mode(), null, id);
    assert.equal(b.dock.current(), 'console', id);
  }
});

test('a spot chosen on the map waits for a pick in the console: it stays open, and the way out is «Отмена»', () => {
  for (const phone of [false, true]) {
    dom.reset();
    device = { finger: true, phone };
    const b = bench();
    const said = [];
    b.app.ctx.ui.flashHint = (x) => said.push(x);
    choosePlace(b.table, [1, 0, 1], () => () => {});
    b.dock.show('console');
    assert.equal(b.dock.current(), 'console');
    assert.deepEqual(b.strip(), ['Отмена']);
    assert.doesNotMatch(said.join(), /Esc/);
    assert.ok(b.hud.querySelector('.sh-options').classList.contains('sh-in-dock'), 'it stays over a dock that covers the scene');
    b.press('Отмена');
    assert.equal(takePlace(b.table), undefined);
    assert.equal(b.dock.current(), phone ? null : 'console', 'on a phone the map shows again');
    // opened before the spot was chosen, it stays
    b.dock.show('console');
    choosePlace(b.table, [1, 0, 1], () => () => {});
    assert.deepEqual(takePlace(b.table), [1, 0, 1]);
    assert.equal(b.dock.current(), 'console');
  }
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
  assert.ok(!b.hud.querySelector('.sh-options').classList.contains('sh-in-dock'));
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
