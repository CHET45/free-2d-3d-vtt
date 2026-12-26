// The fake page of the tests: a failed comparison of two of its nodes says so in a few lines.

import { dom } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html, render } from 'lit-html';

beforeEach(() => dom.reset());

test('a failed comparison of two nodes does not print the page around them', () => {
  const rows = Array.from({ length: 5 }, (_, i) => i);
  render(html`<ul>${rows.map((i) => html`<li class="row" @click=${() => i}><button>${i}</button></li>`)}</ul>`, document.body);
  const [a, b] = document.body.querySelectorAll('li');
  assert.throws(() => assert.equal(a, b), (e) => {
    // before, the text did not fit into a message at all, and making it took gigabytes
    assert.match(e.message, /localName: 'li'/);
    assert.ok(e.message.length < 2000, `${e.message.length} characters`);
    return true;
  });
});
