// A name cut with «…» is read whole: over it for a mouse, held for a finger; what fits says nothing.

import { dom, FakeEvent, click } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { HOLD_MS } from '../../input-core.ts';
import { readCutLines } from './cut-names.ts';

const LONG = 'Старшая жрица Затонувшего храма';

beforeEach(() => {
  dom.reset();
  globalThis.MouseEvent = FakeEvent;
  globalThis.getComputedStyle = (el) => ({ textOverflow: el.classList.contains('name') ? 'ellipsis' : 'clip' });
  mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => {
  mock.timers.reset();
  delete globalThis.getComputedStyle;
});

function page(wide, title) {
  const root = document.createElement('div');
  const row = document.createElement('button');
  const name = document.createElement('span');
  name.setAttribute('class', 'name');
  name.textContent = LONG;
  if (title) name.setAttribute('title', title);
  for (const [el, w] of [[name, wide], [row, 100], [root, 100]]) Object.defineProperties(el, { scrollWidth: { value: w, configurable: true }, clientWidth: { value: 100, configurable: true } });
  row.append(name);
  root.append(row);
  document.body.append(root);
  const said = [];
  const pressed = [];
  row.addEventListener('click', () => pressed.push('click'));
  const off = readCutLines(root, (text) => said.push(text));
  const at = (type, pointerType) => name.dispatchEvent(new FakeEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType, clientX: 1, clientY: 1 }));
  return { name, said, pressed, off, at };
}

test('a mouse over a cut name gets it whole as a hint; a hint of its own stays, and a name that fits has none', () => {
  const p = page(180);
  p.at('pointerover', 'mouse');
  assert.equal(p.name.getAttribute('title'), LONG);
  p.name.textContent = 'Другое длинное имя противника';
  p.at('pointerover', 'mouse');
  assert.equal(p.name.getAttribute('title'), 'Другое длинное имя противника', 'renamed since');
  p.name.textContent = 'Волк';
  Object.defineProperty(p.name, 'scrollWidth', { value: 60, configurable: true });
  p.at('pointerover', 'mouse');
  assert.equal(p.name.getAttribute('title'), null, 'a short name keeps no hint of the long one');
  const own = page(180, 'своя подсказка');
  own.at('pointerover', 'mouse');
  assert.equal(own.name.getAttribute('title'), 'своя подсказка');
  const fits = page(100);
  fits.at('pointerover', 'mouse');
  assert.equal(fits.name.getAttribute('title'), null);
});

test('a finger held on a cut name reads it and presses nothing; a tap presses, and a name that fits says nothing', () => {
  const p = page(180, LONG);
  p.at('pointerdown', 'touch');
  mock.timers.tick(HOLD_MS);
  p.at('pointerup', 'touch');
  click(p.name);
  assert.deepEqual([p.said, p.pressed], [[LONG], []]);
  p.at('pointerdown', 'touch');
  p.at('pointerup', 'touch');
  click(p.name);
  assert.deepEqual([p.said, p.pressed], [[LONG], ['click']]);
  const fits = page(100);
  fits.at('pointerdown', 'touch');
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(fits.said, []);
  p.off();
  p.at('pointerdown', 'touch');
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(p.said, [LONG]);
});
