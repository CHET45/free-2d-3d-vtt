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
