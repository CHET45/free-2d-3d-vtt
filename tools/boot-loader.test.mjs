// tools/boot-loader.test.mjs
// The loading screen goes into a page's HTML once: styles in the head, markup first in the body.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withBootLoader } from './boot-loader.mjs';

const PAGE = '<!doctype html><html><head><title>x</title></head><body class="workshop-page"><div id="app"></div></body></html>';

test('styles in the head, markup first in the body, once', () => {
  const out = withBootLoader(PAGE);
  assert.match(out, /<style id="boot-loader-css">[^<]*#boot-loader\{[^<]*<\/style><\/head>/);
  assert.match(out, /<body class="workshop-page"><div id="boot-loader"/);
  assert.ok(out.indexOf('id="boot-loader"') < out.indexOf('id="app"'));
  assert.equal(withBootLoader(out), out);
});

test('every fixed line stands in both languages, and the styles leave the one of the page', () => {
  const out = withBootLoader(PAGE);
  const ru = [...out.matchAll(/<span class="bl-ru">([^<]+)<\/span><span class="bl-en">([^<]+)<\/span>/g)];
  assert.equal(ru.length, 4);
  for (const [, russian, english] of ru) {
    assert.match(russian, /[А-Яа-я]/);
    assert.doesNotMatch(english, /[А-Яа-я]/);
  }
  assert.match(out, /html:lang\(en\) \.bl-ru,html:not\(:lang\(en\)\) \.bl-en\{display:none\}/);
  assert.doesNotMatch(out.replace(/<span class="bl-ru">[^<]+<\/span>/g, ''), /[А-Яа-я]/, 'no Russian line without its English');
});
