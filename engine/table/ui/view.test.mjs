// A panel follows its topics, and one whose nodes were taken away from outside is drawn anew.

import { dom, text } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html } from 'lit-html';
import { mountView, touchesChar } from './view.ts';

test('a panel whose text was taken out of it is drawn anew and goes on following the table', (t) => {
  dom.reset();
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  const frame = () => { for (const fn of frames.splice(0)) fn(); };
  const said = t.mock.method(console, 'error', () => {});
  let changed = () => {};
  const store = { on: (_topics, fn) => { changed = fn; return () => {}; } };
  const host = document.createElement('div');
  host.className = 'gm-part';
  document.body.append(host);
  let round = 1;
  const view = mountView(host, store, ['turn'], () => html`<p>${html`<b>Раунд ${round}</b>`}</p>`);
  assert.equal(text(host), 'Раунд 1');
  host.querySelector('b').textContent = '';
  round = 2;
  changed();
  frame();
  assert.equal(text(host), 'Раунд 2');
  assert.match(said.mock.calls[0].arguments[0], /gm-part/);
  round = 3;
  changed();
  frame();
  assert.equal(text(host), 'Раунд 3');
  assert.equal(said.mock.callCount(), 1);
  view.dispose();
  assert.equal(text(host), '');
});

test('a panel of one character is not drawn for an edit of another, and is for what came whole or is gone', () => {
  dom.reset();
  let drawn = 0;
  globalThis.requestAnimationFrame = (fn) => fn();
  let changed = () => {};
  const tokens = { 't-rin': { char: 'rin' }, 't-wolf': { char: 'wolf' } };
  const store = { token: (id) => tokens[id], on: (_topics, fn) => { changed = fn; return () => {}; } };
  const view = mountView(document.createElement('div'), store, ['chars', 'tokens', 'turn'], () => (drawn++, html`<p></p>`), undefined, touchesChar(store, (id) => id === 'rin'));
  const draws = (change) => {
    const was = drawn;
    changed(change);
    return drawn > was;
  };
  assert.equal(draws({ topic: 'chars', ids: ['wolf'] }), false);
  assert.equal(draws({ topic: 'tokens', ids: ['t-wolf'] }), false);
  assert.equal(draws({ topic: 'chars', ids: ['wolf', 'rin'] }), true);
  assert.equal(draws({ topic: 'tokens', ids: ['t-rin'] }), true);
  assert.equal(draws({ topic: 'tokens', ids: ['t-gone'] }), true);
  assert.equal(draws({ topic: 'chars' }), true);
  assert.equal(draws({ topic: 'turn' }), true);
  view.dispose();
});
