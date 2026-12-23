// The dev server scans only the pages it serves for dependencies to pre-bundle.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viteConfig } from './config.mjs';

test('the dev scan of dependencies starts from the players\' and the GM\'s pages, never the workshop with its virtual rigs module', () => {
  const entries = viteConfig('example', { dev: true }).optimizeDeps.entries;
  assert.deepEqual(entries, ['pages/player/index.html', 'pages/gm/index.html']);
});
