// A field that saves after a pause in the typing gives up its text when the page is hidden or goes away.

import { dom, FakeEvent } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html, render } from 'lit-html';
import { field } from './field.ts';
import { sendLate, sendOnLeaving } from './late.ts';

function mounted(o, tag = 'textarea') {
  const host = document.createElement('div');
  document.body.append(host);
  const said = [];
  const opts = { value: '', commit: (v) => said.push(v), ...o };
  render(tag === 'textarea' ? html`<textarea ${field(opts)}></textarea>` : html`<input ${field(opts)}>`, host);
  const el = host.querySelector(tag);
  return { el, said, host, type: (text) => { el.value = text; el.dispatchEvent(new FakeEvent('input', { bubbles: true })); } };
}

test('typed text goes with the page: a field that waits for a pause, and any text of several lines', (t) => {
  dom.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const waits = mounted({ debounce: 600 });
  const area = mounted({});
  const number = mounted({}, 'input');
  waits.type('старая рана');
  area.type('заметка');
  number.type('1');
  assert.deepEqual([waits.said, area.said], [[], []]);
  sendLate();
  assert.deepEqual([waits.said, area.said, number.said], [['старая рана'], ['заметка'], []], 'a number half typed is not saved');
  sendLate();
  t.mock.timers.tick(5000);
  assert.deepEqual([waits.said.length, area.said.length], [1, 1], 'once');
  waits.type('старая рана ноет');
  t.mock.timers.tick(600);
  sendLate();
  assert.deepEqual(waits.said, ['старая рана', 'старая рана ноет']);
});

test('a page hidden or gone sends first what the fields hold, then what the store holds', (t) => {
  dom.reset();
  const heard = {};
  t.mock.method(globalThis, 'addEventListener', (type, fn) => void (heard[type] = fn));
  const log = [];
  const f = mounted({ debounce: 600, commit: (v) => log.push(v) });
  sendOnLeaving((last) => (log.push(`flush ${last}`), last));
  f.type('раз');
  document.visibilityState = 'hidden';
  document.dispatchEvent(new FakeEvent('visibilitychange'));
  document.visibilityState = 'visible';
  f.type('два');
  heard.pagehide({});
  assert.deepEqual(log, ['раз', 'flush false', 'два', 'flush true']);
  const was = location.reloads;
  heard.pageshow({ persisted: false });
  assert.equal(location.reloads, was);
  heard.pageshow({ persisted: true });
  assert.equal(location.reloads, was + 1, 'what left out of turn may not go again');
});

test('a text the field does not take is said, with what was typed, before the old value comes back', () => {
  dom.reset();
  const lost = [];
  const f = mounted({ value: 30, parse: (raw) => (/^\d+$/.test(raw) ? Number(raw) : undefined), refused: (raw) => lost.push(raw) }, 'input');
  f.el.dispatchEvent(new FakeEvent('blur'));
  f.type('40');
  f.el.dispatchEvent(new FakeEvent('blur'));
  assert.deepEqual([f.said, lost], [[40], []]);
  f.type('далеко');
  f.el.dispatchEvent(new FakeEvent('blur'));
  assert.deepEqual([f.said, lost, f.el.value], [[40], ['далеко'], '30']);
});

test('a text whose panel is taken away while it is typed is saved then, and never again when the page goes', () => {
  dom.reset();
  const area = mounted({});
  const waits = mounted({ debounce: 600 });
  area.type('заметка');
  waits.type('рана');
  render(html`<p>другое</p>`, area.host);
  render(html`<p>другое</p>`, waits.host);
  assert.deepEqual([area.said, waits.said], [['заметка'], ['рана']]);
  const gone = mounted({});
  gone.type('уже сняли со страницы');
  gone.host.remove();
  sendLate();
  assert.deepEqual([area.said.length, waits.said.length, gone.said.length], [1, 1, 0]);
});
