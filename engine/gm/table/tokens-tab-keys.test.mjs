// Every action of the tab «Фигурки» can be reached from the keyboard: the row buttons by the arrow keys from the
// row's HP field (Tab still goes HP to HP), and the colours of the quick NPC as a radio group.

import { dom, press } from '../../table/ui/fake-html.mjs';
import { gm, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// fake elements are cyclic: compare them with === only, an assertion diff of one would never finish

const { mountTokensTab } = await import('./tokens-tab.ts');

beforeEach(() => dom.reset());

function open() {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({
    you: { role: 'gm', name: '' },
    chars: [gm('goblin', 'Гоблин', { unique: false }), gm('boss', 'Босс')],
    tokens: [token('g1', 'goblin', { label: 'Гоблин 1', vitals: { hp: 7, hpMax: 7, hpTemp: 0, counters: [] } }), token('b1', 'boss')],
  }));
  const body = document.createElement('div');
  document.body.appendChild(body);
  const shown = [];
  const tab = { body, setBadge() {}, onShow: (fn) => shown.push(fn), onHide() {} };
  mountTokensTab(tab, b.table);
  for (const fn of shown) fn();
  dom.flush();
  return { b, body };
}

const rowOf = (body, id) => body.querySelector(`[data-token="${id}"]`);

test('from a row\'s HP field the arrow keys walk its buttons and back', () => {
  const { body } = open();
  const row = rowOf(body, 'g1');
  const hp = row.querySelector('input');
  // the row's tools; the name before the field is a pointer's way to the sheet and no stop of the arrows
  const buttons = row.querySelectorAll('button').filter((b) => !b.classList.contains('gm-trow-open'));
  assert.ok(buttons.length >= 4);
  hp.focus();
  hp.value = '7';
  hp.selectionStart = hp.selectionEnd = 1;
  press(hp, 'ArrowRight');
  assert.ok(document.activeElement === buttons[0], 'at the end of the text ArrowRight goes to the first button');
  press(buttons[0], 'ArrowRight');
  assert.ok(document.activeElement === buttons[1]);
  press(buttons[1], 'ArrowLeft');
  press(buttons[0], 'ArrowLeft');
  assert.ok(document.activeElement === hp);
});

test('the colours of the quick NPC are a radio group with one stop on Tab, moved by the arrows', () => {
  const { body } = open();
  const swatches = () => body.querySelectorAll('.gm-swatch');
  const stops = () => swatches().filter((s) => s.getAttribute('tabindex') !== '-1');
  assert.equal(stops().length, 1);
  assert.equal(stops()[0].getAttribute('aria-checked'), 'true');
  swatches()[0].focus();
  press(swatches()[0], 'ArrowRight');
  dom.flush();
  assert.equal(swatches()[1].getAttribute('aria-checked'), 'true');
  assert.ok(document.activeElement === swatches()[1]);
  assert.ok(stops().length === 1 && stops()[0] === swatches()[1]);
});
