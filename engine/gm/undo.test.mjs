// The GM's one order of steps on the page: what the two buttons say, what a press asks of the server, whose Ctrl+Z it is.

import { FakeEvent, click, dom } from '../table/ui/fake-html.mjs';
import { settle, snapshot, tableBench } from '../table/ui/bench.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// The stand-in page has no window events; the chords are heard on the window in the capture phase
const heardOnWindow = new Map();
globalThis.addEventListener = (type, fn) => heardOnWindow.set(type, [...(heardOnWindow.get(type) ?? []), fn]);
globalThis.removeEventListener = (type, fn) => heardOnWindow.set(type, (heardOnWindow.get(type) ?? []).filter((f) => f !== fn));

const { leftText, mountUndo, stepBackOf, stepName } = await import('./undo.ts');
beforeEach(() => {
  dom.reset();
  heardOnWindow.clear();
});

function setup() {
  const b = tableBench({ role: 'gm', name: '' });
  const input = { dragging: false, mode: null };
  b.app.ctx.input.dragging = () => input.dragging;
  b.app.ctx.input.mode = () => input.mode;
  const undo = mountUndo(b.table);
  b.connect(snapshot({ you: { role: 'gm', name: '' } }));
  const top = b.app.ctx.ui.shell.top;
  return {
    ...b, undo, input,
    back: () => top.querySelector('.gm-undo-back'),
    again: () => top.querySelector('.gm-undo-again'),
    head: (back, again = null) => (b.socket.fire('undo', { back, again }), dom.flush()),
    steps: () => b.socket.requests('undo:step'),
  };
}
function chord(target, init = {}) {
  const e = new FakeEvent('keydown', { bubbles: true, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, code: 'KeyZ', ...init });
  e.target = target;
  for (const fn of heardOnWindow.get('keydown') ?? []) fn(e);
  return e;
}

test('the buttons always stand there, and say in their hints which step is next', () => {
  const b = setup();
  assert.deepEqual([b.back(), b.again()].map((x) => [x.disabled, x.getAttribute('title')]), [[true, 'Отменять нечего'], [true, 'Возвращать нечего']]);
  b.head({ n: 'p1', label: 'урон 5\nСтраж, Лучник' });
  assert.equal(b.back().disabled, false);
  assert.equal(b.back().getAttribute('title'), 'Отменить (Ctrl+Z): урон 5, Страж, Лучник');
  assert.equal(b.back().textContent.trim(), '↶', 'the name of the step never makes the row wider');
  b.head(null, { n: 'p1', label: 'урон 5\nСтраж' });
  assert.deepEqual([b.back().disabled, b.again().disabled], [true, false]);
  assert.match(b.again().getAttribute('title'), /^Вернуть отменённое: урон 5, Страж/);
  assert.equal(stepBackOf(b.table), b.undo);
  b.undo.dispose();
  assert.equal(stepBackOf(b.table), undefined);
  assert.equal(heardOnWindow.get('keydown').length, 0);
});

test('a press names the step it saw, and tells what was left as it is', async () => {
  const b = setup();
  b.socket.answer('undo:step', () => ({ ok: true, label: 'урон 5\nСтраж', done: true, left: [{ why: 'changed', who: 'Лучник' }] }));
  b.head({ n: 'p7', label: 'урон 5\nСтраж' });
  click(b.back());
  await settle();
  assert.deepEqual(b.steps(), [{ n: 'p7' }]);
  assert.deepEqual(b.toasts, ['Отменено: урон 5, Страж. С тех пор изменилось и осталось как есть: Лучник']);
  b.head(null, { n: 'p7', label: 'урон 5\nСтраж' });
  click(b.again());
  await settle();
  assert.deepEqual(b.steps()[1], { n: 'p7', again: true });
  assert.match(b.toasts[1], /^Возвращено: /);
});

test('another page was quicker: nothing is taken back blindly', async () => {
  const b = setup();
  b.socket.answer('undo:step', () => {
    b.head({ n: 'p8', label: 'раунд 2' });
    return { ok: false, code: 'stale' };
  });
  b.head({ n: 'p7', label: 'урон 5' });
  click(b.back());
  await settle();
  assert.equal(b.steps().length, 1);
  assert.match(b.toasts[0], /^Последним за это время стало другое: раунд 2\./);
});

test('Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y are steps; a held key is one', async () => {
  const b = setup();
  b.socket.answer('undo:step', () => ({ ok: true, label: 'урон 5', done: true, left: [] }));
  b.head({ n: 'p1', label: 'урон 5' }, { n: 'p2', label: 'раунд' });
  assert.equal(chord(document.body).defaultPrevented, true);
  chord(document.body, { repeat: true });
  chord(document.body, { shiftKey: true });
  chord(document.body, { code: 'KeyY' });
  chord(document.body, { altKey: true });
  chord(document.body, { ctrlKey: false });
  await settle();
  assert.deepEqual(b.steps(), [{ n: 'p1' }, { n: 'p2', again: true }, { n: 'p2', again: true }]);
});

test('in a text field and under an open dialog the chord is the browser\'s own', async () => {
  const b = setup();
  b.head({ n: 'p1', label: 'урон 5' });
  const field = document.createElement('textarea');
  document.body.appendChild(field);
  assert.equal(chord(field).defaultPrevented, false);
  const dialog = document.createElement('div');
  dialog.setAttribute('data-modal', '');
  document.body.appendChild(dialog);
  assert.equal(chord(document.body).defaultPrevented, false);
  await settle();
  assert.deepEqual(b.steps(), []);
});

test('nothing goes while a figure is in the hand or the map is being set up; with no step a hint says so', async () => {
  const b = setup();
  chord(document.body);
  await settle();
  assert.deepEqual(b.app.hints, ['Отменять нечего']);
  b.head({ n: 'p1', label: 'урон 5' });
  b.input.dragging = true;
  chord(document.body);
  b.input.dragging = false;
  b.input.mode = 'map-walls';
  chord(document.body);
  await settle();
  assert.deepEqual(b.steps(), []);
  assert.match(b.app.hints[1], /клавиша Z/);
});

test('the press waits for a blow that is still on its way', async () => {
  const b = setup();
  const sent = { left: true };
  b.table.store.unsent = () => sent.left;
  b.socket.answer('undo:step', () => ({ ok: true, label: 'урон 5', done: true, left: [] }));
  b.head({ n: 'p1', label: 'старое' });
  click(b.back());
  await settle();
  assert.deepEqual(b.steps(), []);
  b.head({ n: 'p2', label: 'урон 5' });
  sent.left = false;
  await new Promise((done) => setTimeout(done, 80));
  assert.deepEqual(b.steps(), [{ n: 'p2' }]);
});

test('a step done again is on its way till its answer', async () => {
  const b = setup();
  const seen = [];
  b.socket.answer('undo:step', () => (seen.push(b.undo.redoing()), { ok: true, label: 'урон 5', done: true, left: [] }));
  b.head({ n: 'p1', label: 'урон 5' }, { n: 'p1', label: 'урон 5' });
  await b.undo.press(false);
  assert.equal(b.undo.redoing(), false);
  await b.undo.press(true);
  assert.deepEqual(seen, [false, true]);
  assert.equal(b.undo.redoing(), false);
});

test('names are few in a line, and every reason has its sentence', () => {
  assert.equal(stepName('урон 5\nСтраж'), 'урон 5, Страж');
  const many = ['а', 'б', 'в', 'г', 'д', 'е'].map((who) => ({ why: 'gone', who }));
  assert.deepEqual(leftText(many), ['Больше нет: а, б, в, г и ещё 2']);
  for (const why of ['changed', 'part', 'there', 'gone', 'over', 'full', 'turns', 'door', 'spent', 'less', 'edited', 'bag', 'other', 'cell', 'unkept']) assert.equal(leftText([{ why, who: '' }]).length, 1, why);
});

test('on a phone the marks stand beside the button of the scene, not over it: its long name is cut', () => {
  const css = readFileSync(new URL('./undo.css', import.meta.url), 'utf8');
  assert.match(css, /grid-template-columns: minmax\(0, auto\) auto;/);
  assert.match(css, /:first-child \{[^}]*max-width: 100%;/);
});
