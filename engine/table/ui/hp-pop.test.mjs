// The hit point popover: one number, damage that takes temporary hit points first, healing up to the maximum, new
// temporary hit points; one edit per button, then it closes.

import { dom, click, press, text, type } from './fake-html.mjs';
import { settle, sheet, snapshot, tableBench } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { openHpPop, readAmount, HP_POP_WIDTH } = await import('./hp-pop.ts');

beforeEach(() => dom.reset());

const T = { char: 'ilya', token: null };

function bench(vitals = { hp: 7, hpMax: 7, hpTemp: 3, counters: [] }) {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('ilya', 'Илья', { vitals })] }));
  return b;
}

function open(b) {
  click(b.hud.querySelector('.sh-vitals .bar.hp .mid'));
  const box = b.hud.querySelector('.sh-pop');
  assert.equal(box.hidden, false);
  return box;
}

const button = (box, label) => box.querySelectorAll('button').find((el) => text(el) === label);

test('the popover as approved: 330 px, a number field focused, three buttons and the note', () => {
  const b = bench();
  const box = open(b);
  assert.equal(HP_POP_WIDTH, 330);
  assert.equal(box.style.width, '330px');
  const input = box.querySelector('input');
  assert.equal(input.getAttribute('type'), 'number');
  assert.equal(input.getAttribute('min'), '0');
  assert.equal(document.activeElement, input);
  assert.deepEqual(box.querySelectorAll('button').map(text), ['Нанести урон', 'Вылечить', 'Дать временные хиты (заменяют прежние)']);
  assert.equal(text(box.querySelector('.hpop-note')), 'Урон сначала снимает временные хиты. Число вводите вы, стол сам ничего не снимает.');
});

test('«Нанести урон» with 5 on 7 / 7 +3 sends one edit {hp: 5, hpTemp: 0} and closes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = bench();
  const box = open(b);
  type(box.querySelector('input'), '5');
  click(button(box, 'Нанести урон'));
  assert.equal(box.hidden, true);
  assert.deepEqual(b.store.hpOf(T), { hp: 5, hpMax: 7, hpTemp: 0 });
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('char:patch'), [{ id: 'ilya', set: { vitals: { hp: 5, hpTemp: 0, was: { hp: 7, hpTemp: 3 } } } }]);
});

test('Enter does nothing by itself', () => {
  const b = bench();
  const box = open(b);
  type(box.querySelector('input'), '5');
  press(box.querySelector('input'), 'Enter');
  assert.equal(box.hidden, false);
  assert.deepEqual(b.store.hpOf(T), { hp: 7, hpMax: 7, hpTemp: 3 });
});

test('«Вылечить» stops at the maximum; «Дать временные хиты» replaces the old ones', () => {
  const b = bench({ hp: 3, hpMax: 7, hpTemp: 9, counters: [] });
  let box = open(b);
  type(box.querySelector('input'), '10');
  click(button(box, 'Вылечить'));
  assert.equal(b.store.hpOf(T).hp, 7);
  dom.flush();
  box = open(b);
  type(box.querySelector('input'), '4');
  click(button(box, 'Дать временные хиты (заменяют прежние)'));
  assert.equal(b.store.hpOf(T).hpTemp, 4);
});

test('a field that holds no whole number is marked and nothing is sent', () => {
  const b = bench();
  const box = open(b);
  type(box.querySelector('input'), '-3');
  click(button(box, 'Нанести урон'));
  assert.equal(box.hidden, false);
  assert.equal(box.querySelector('input').getAttribute('aria-invalid'), 'true');
  assert.deepEqual(b.store.hpOf(T), { hp: 7, hpMax: 7, hpTemp: 3 });
});

test('the popover can be opened from anywhere with a target (the sheet\'s head will)', () => {
  const b = bench();
  const anchor = document.createElement('button');
  b.hud.appendChild(anchor);
  openHpPop(b.table, anchor, T);
  assert.equal(b.table.ctx.ui.shell.pop.isOpen(anchor), true);
});

test('readAmount takes whole numbers of 0 and up', () => {
  assert.equal(readAmount('5'), 5);
  assert.equal(readAmount(' 12 '), 12);
  assert.equal(readAmount('0'), 0);
  assert.equal(readAmount(''), undefined);
  assert.equal(readAmount('-1'), undefined);
  assert.equal(readAmount('2.5'), undefined);
});
