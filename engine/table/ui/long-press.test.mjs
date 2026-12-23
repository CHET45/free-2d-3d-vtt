// A finger held on a button is its right click: once, only at rest, never for a mouse, and with no click after it.

import { dom, FakeEvent, click } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { HOLD_MS, TAP_TOUCH_PX } from '../../input-core.ts';
import { longPress } from './long-press.ts';

beforeEach(() => {
  dom.reset();
  globalThis.MouseEvent = FakeEvent;
  mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => mock.timers.reset());

function stage() {
  const host = document.createElement('div');
  const cell = document.createElement('button');
  cell.setAttribute('class', 'cell');
  host.append(cell);
  document.body.append(host);
  const log = [];
  cell.addEventListener('contextmenu', (e) => log.push(`menu ${e.clientX},${e.clientY}`));
  cell.addEventListener('click', () => log.push('click'));
  const off = longPress(host, (t) => t?.closest?.('.cell') ?? null);
  const at = (type, x = 10, y = 10, pointerType = 'touch') =>
    cell.dispatchEvent(new FakeEvent(type, { bubbles: true, pointerId: 1, pointerType, clientX: x, clientY: y }));
  return { log, off, at, cell };
}

test('a held finger opens the menu at its place, and its release is no click; the next tap is one', () => {
  const s = stage();
  s.at('pointerdown');
  mock.timers.tick(HOLD_MS - 1);
  assert.deepEqual(s.log, []);
  mock.timers.tick(1);
  s.at('pointerup');
  click(s.cell);
  assert.deepEqual(s.log, ['menu 10,10']);
  s.at('pointerdown');
  s.at('pointerup');
  click(s.cell);
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(s.log, ['menu 10,10', 'click']);
});

test('a finger that moves on, a mouse and a removed listener open nothing', () => {
  const s = stage();
  s.at('pointerdown');
  s.at('pointermove', 10 + TAP_TOUCH_PX + 1);
  mock.timers.tick(HOLD_MS);
  s.at('pointerdown', 10, 10, 'mouse');
  mock.timers.tick(HOLD_MS);
  s.off();
  s.at('pointerdown');
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(s.log, []);
});

test('the browser\'s own menu of a held finger is not doubled', () => {
  const s = stage();
  s.at('pointerdown');
  s.at('contextmenu', 12, 12);
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(s.log, ['menu 12,12']);
});

test('a right click of a mouse swallows no click after it', () => {
  const s = stage();
  s.at('pointerdown', 10, 10, 'mouse');
  s.at('contextmenu', 10, 10, 'mouse');
  click(s.cell);
  assert.deepEqual(s.log, ['menu 10,10', 'click']);
});
