// The pieces several panels share, rendered into the fake DOM against the real store.

import { dom, click, press, text, type } from './fake-html.mjs';
import { card, gm, sheet, snapshot, storeBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html, render } from 'lit-html';
import { avatar, counterRow, hpBar, quickHp, twoStep } from './parts.ts';

beforeEach(() => dom.reset());

function show(tpl) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  render(tpl, host);
  return host;
}

const PORTRAIT = '0123456789abcdef0123.webp';

function yuli(extra = {}) {
  const b = storeBench();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий', extra)], tokens: [token('t1', 'yuli')] }));
  return b;
}

test('an avatar shows the portrait over the first letter, and the letter alone when there is none', () => {
  const look = { color: '#3366cc' };
  const withPicture = show(avatar({ name: 'юлий', portrait: PORTRAIT, look }, 40));
  const img = withPicture.querySelector('img');
  assert.equal(img.getAttribute('src'), '/media/' + PORTRAIT);
  assert.equal(text(withPicture), 'Ю');
  const box = withPicture.querySelector('.avatar');
  assert.match(box.getAttribute('style'), /40px/);
  assert.match(box.getAttribute('style'), /#3366cc/);

  const plain = show(avatar({ name: '  ёжик', portrait: null, look }, 28));
  assert.equal(plain.querySelector('img'), null);
  assert.equal(text(plain), 'Ё');
  assert.equal(text(show(avatar({ name: '', portrait: null, look }, 28))), '?');
  assert.equal(text(show(avatar({ name: '\u{1f409} Дракон', portrait: null, look }, 28))), '\u{1f409}');
});

test('a portrait that does not load gives way to the letter, and a new one that loads comes back', () => {
  const host = show(avatar({ name: 'Юлий', portrait: PORTRAIT, look: { color: '#3366cc' } }, 40));
  const img = host.querySelector('img');
  img.dispatchEvent(new Event('error'));
  assert.equal(img.hidden, true);
  img.dispatchEvent(new Event('load'));
  assert.equal(img.hidden, false);
});

test('a portrait that was not there is asked for again, later each time, and comes back by itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked = [];
  const real = globalThis.Image;
  globalThis.Image = class { constructor() { asked.push(this); } };
  t.after(() => (globalThis.Image = real));
  const face = () => show(avatar({ name: 'Рин', portrait: PORTRAIT.replace('0', 'f'), look: { color: '#3366cc' } }, 40)).querySelector('img');
  const [a, b, gone] = [face(), face(), face()];
  for (const img of [a, b, gone]) img.dispatchEvent(new Event('error'));
  gone.remove();
  t.mock.timers.tick(4_000);
  assert.deepEqual(asked.map((x) => x.src), [a.getAttribute('src')], 'once for all of them');
  asked[0].onerror();
  t.mock.timers.tick(4_000);
  assert.equal(asked.length, 1);
  t.mock.timers.tick(4_000);
  asked[1].onload();
  assert.deepEqual([a.hidden, b.hidden, gone.hidden], [false, false, true]);
  t.mock.timers.tick(600_000);
  assert.equal(asked.length, 2);
  // another portrait while the old one is on its way
  a.dispatchEvent(new Event('error'));
  b.dispatchEvent(new Event('error'));
  t.mock.timers.tick(4_000);
  a.setAttribute('src', '/media/new.webp');
  asked[2].onload();
  assert.equal(a.getAttribute('src'), '/media/new.webp');
  assert.equal(b.hidden, false);
  asked.length = 2;
  a.setAttribute('src', b.getAttribute('src'));
  // nobody shows it any more: nothing is asked
  a.dispatchEvent(new Event('error'));
  a.remove();
  t.mock.timers.tick(600_000);
  assert.equal(asked.length, 2);
});

test('an avatar never puts a colour that is not one into its style', () => {
  const host = show(avatar({ name: 'Юлий', portrait: null, look: { color: 'red;background:url(x)' } }, 40));
  assert.doesNotMatch(host.querySelector('.avatar').getAttribute('style'), /url/);
});

test('the HP bar is filled by the share of HP, coloured by band, with temporary HP as a cap', () => {
  const full = show(hpBar({ hp: 23, hpMax: 31, hpTemp: 0 }));
  const fill = full.querySelector('.hpbar i');
  assert.match(fill.getAttribute('style'), /width:\s*74\.2%/);
  assert.ok(fill.classList.contains('hp-high'));
  assert.equal(full.querySelector('.hpbar').getAttribute('aria-label'), 'Хиты 23 из 31');
  assert.equal(full.querySelector('.hp-temp'), null);

  assert.ok(show(hpBar({ hp: 15, hpMax: 31, hpTemp: 0 })).querySelector('.hp-mid'));
  assert.ok(show(hpBar({ hp: 7, hpMax: 31, hpTemp: 0 })).querySelector('.hp-low'));
  assert.ok(show(hpBar({ hp: 0, hpMax: 0, hpTemp: 0 })).querySelector('.hp-low'));
  assert.ok(show(hpBar({ hp: 31, hpMax: 31, hpTemp: 5 })).querySelector('.hp-temp'));
});

test('quick HP shows the numbers and takes "-7" with Enter, keeping the field ready for the next hit', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = yuli();
  const target = { char: 'yuli', token: 't1' };
  const host = show(quickHp(b.table, target, b.store.hpOf(target), false));
  assert.match(text(host), /23 \/ 31/);
  const input = host.querySelector('input');
  assert.equal(input.value, '23');
  type(input, '-7');
  press(input, 'Enter');
  assert.equal(b.store.hpOf(target).hp, 16);
  assert.equal(document.activeElement, input);
  assert.equal(input.selected, true);
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch'), [{ id: 'yuli', set: { vitals: { hp: 16, was: { hp: 23 } } } }]);
});

test('a signed number heals up to the maximum and harms down to zero; a plain number is taken as it is', () => {
  const b = yuli();
  const target = { char: 'yuli', token: 't1' };
  const field = () => show(quickHp(b.table, target, b.store.hpOf(target), false)).querySelector('input');
  const enter = (value) => {
    const input = field();
    type(input, value);
    press(input, 'Enter');
    return b.store.hpOf(target).hp;
  };
  assert.equal(enter('+50'), 31);
  assert.equal(enter('\u{2212}100'), 0);
  assert.equal(enter('45'), 45);
  assert.equal(enter('+3'), 45);
  assert.equal(enter('-5'), 40);
  assert.equal(enter('abc'), 40);
});

test('minus and plus change HP by one, by five with Shift, within zero and the maximum', () => {
  const b = yuli();
  const target = { char: 'yuli', token: 't1' };
  const host = show(quickHp(b.table, target, b.store.hpOf(target), false));
  const [minus, plus] = host.querySelectorAll('button');
  assert.equal(minus.getAttribute('aria-label'), 'Убавить');
  assert.equal(plus.getAttribute('aria-label'), 'Прибавить');
  click(minus);
  assert.equal(b.store.hpOf(target).hp, 22);
  click(minus, { shiftKey: true });
  assert.equal(b.store.hpOf(target).hp, 17);
  click(plus, { shiftKey: true });
  click(plus, { shiftKey: true });
  click(plus, { shiftKey: true });
  assert.equal(b.store.hpOf(target).hp, 31);
  for (let i = 0; i < 8; i++) click(minus, { shiftKey: true });
  assert.equal(b.store.hpOf(target).hp, 0);
});

test('disabled quick HP takes nothing', () => {
  const b = yuli();
  const target = { char: 'yuli', token: 't1' };
  const host = show(quickHp(b.table, target, b.store.hpOf(target), true));
  assert.ok(host.querySelectorAll('button, input').every((el) => el.disabled));
});

test('quick HP on a figurine of a template edits that figurine', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = storeBench({ role: 'gm', name: '' });
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })], tokens: [token('g1', 'goblin', { vitals, label: 'Гоблин 1' })] }));
  const target = { char: 'goblin', token: 'g1' };
  const host = show(quickHp(b.table, target, b.store.hpOf(target), false));
  click(host.querySelector('button'));
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'g1', vitals: { hp: 6, was: { hp: 7 } } }]);
  assert.deepEqual(b.socket.requests('char:patch'), []);
});

test('a counter row shows name, value and maximum, and its buttons stay within zero and the maximum', () => {
  const counters = [{ id: 'ce', name: 'Проклятая энергия', cur: 3, max: 5 }, { id: 'luck', name: 'Удача', cur: 0, max: null }];
  const b = yuli({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters } });
  const target = { char: 'yuli', token: 't1' };
  const row = (id, access = 'full') => show(counterRow(b.table, target, b.store.countersOf(target).find((c) => c.id === id), access));
  const cur = (id) => b.store.countersOf(target).find((c) => c.id === id).cur;

  const energy = row('ce');
  assert.match(text(energy), /Проклятая энергия/);
  assert.match(text(energy), /\/ 5/);
  assert.equal(energy.querySelector('input').value, '3');
  const [minus, plus] = energy.querySelectorAll('button');
  click(plus);
  click(plus);
  click(plus);
  assert.equal(cur('ce'), 5);
  click(minus, { shiftKey: true });
  click(minus);
  assert.equal(cur('ce'), 0);

  const luck = row('luck', 'vitals');
  assert.doesNotMatch(text(luck), /\//);
  click(luck.querySelectorAll('button')[0]);
  assert.equal(cur('luck'), 0);
  click(luck.querySelectorAll('button')[1], { shiftKey: true });
  assert.equal(cur('luck'), 5);

  const watched = row('ce', 'none');
  assert.equal(watched.querySelectorAll('button').length, 0);
  assert.equal(watched.querySelector('input').disabled, true);
});

test('a counter value takes a signed number', () => {
  const counters = [{ id: 'ce', name: 'ПЭ', cur: 4, max: 10 }];
  const b = yuli({ vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters } });
  const target = { char: 'yuli', token: 't1' };
  const input = show(counterRow(b.table, target, b.store.countersOf(target)[0], 'full')).querySelector('input');
  type(input, '-3');
  press(input, 'Enter');
  assert.equal(b.store.countersOf(target)[0].cur, 1);
});

test('a typed step goes also where the page sees no room for it, as a press does; a plain number, «+0» and a word do not', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const counters = [{ id: 'ce', name: 'ПЭ', cur: 10, max: 10 }];
  const b = yuli({ vitals: { hp: 31, hpMax: 31, hpTemp: 0, counters } });
  const target = { char: 'yuli', token: 't1' };
  const hp = show(quickHp(b.table, target, b.store.hpOf(target), false)).querySelector('input');
  for (const words of ['31', '+0', 'ой']) {
    type(hp, words);
    press(hp, 'Enter');
  }
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch'), []);
  type(hp, '+5');
  press(hp, 'Enter');
  const ce = show(counterRow(b.table, target, b.store.countersOf(target)[0], 'full')).querySelector('input');
  type(ce, '+2');
  press(ce, 'Enter');
  t.mock.timers.tick(150);
  assert.deepEqual(b.socket.requests('char:patch').map((r) => r.set), [{
    vitals: { hp: 31, was: { hp: 31 }, over: { hp: 5 } }, counters: [{ op: 'set', id: 'ce', cur: 10, was: 10, over: 2 }],
  }]);
});

test('a two-step button asks once more, acts on the second click, and forgets after three seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const host = show(twoStep('Удалить', 'Точно удалить?', () => runs++, { cls: 'danger', title: 'Удалить персонажа' }));
  const button = host.querySelector('button');
  assert.match(text(button), /Удалить/);
  assert.match(text(button), /Точно удалить\?/);
  assert.ok(button.classList.contains('danger'));
  assert.equal(button.title, 'Удалить персонажа');
  assert.equal(button.hasAttribute('data-armed'), false);

  click(button);
  assert.equal(runs, 0);
  assert.equal(button.hasAttribute('data-armed'), true);
  click(button);
  assert.equal(runs, 1);
  assert.equal(button.hasAttribute('data-armed'), false);

  click(button);
  t.mock.timers.tick(3000);
  assert.equal(button.hasAttribute('data-armed'), false);
  click(button);
  assert.equal(runs, 1);

  const off = show(twoStep('Убрать', 'Убрать?', () => runs++, { disabled: true })).querySelector('button');
  assert.equal(off.disabled, true);
  assert.equal(off.hasAttribute('title'), false);
});

test('a card view keeps its hp, so a foreign figurine still has a bar', () => {
  const b = storeBench();
  b.connect(snapshot({ chars: [card('mirra', 'Мирра')], tokens: [token('m1', 'mirra')] }));
  const host = show(html`${hpBar(b.store.hpOf({ char: 'mirra', token: 'm1' }))}`);
  assert.ok(host.querySelector('.hpbar'));
});
