// From a stack line of the code the dev server gave to the line of the scene file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { framesOf, placeInSource, sourceOf } from './source-place.ts';

test('the frames of a stack are the project\'s own files, with and without Vite\'s mark, in Chrome and Firefox', () => {
  const chrome = [
    'TypeError: x',
    '    at wall (http://localhost:3100/scenes/cave/parts/hall.ts?t=1733300000000:45:7)',
    '    at http://localhost:3100/node_modules/.vite/deps/three.js?v=1:3:4',
    '    at frame (http://localhost:3100/engine/loop.ts:216:9)',
    '    at chrome-extension://abc/scenes/x.ts:1:2',
  ].join('\n');
  assert.deepEqual(framesOf(chrome).map((f) => [f.file, f.line, f.col]), [['scenes/cave/parts/hall.ts', 45, 7], ['engine/loop.ts', 216, 9]]);
  assert.equal(framesOf(chrome)[0].url, 'http://localhost:3100/scenes/cave/parts/hall.ts?t=1733300000000');
  assert.deepEqual(framesOf('build@http://127.0.0.1:3100/scenes/cave/scene.ts:12:5\n').map((f) => [f.file, f.line, f.col]), [['scenes/cave/scene.ts', 12, 5]]);
  assert.deepEqual(framesOf('at Ce (http://localhost:3000/assets/index-abc.js:1:9999)'), []);
});

// AAAA: 0:0 of the source; EACE: 2 on, a line down, 2 on; gCAAgC..: a number of two digits
test('a map gives the nearest place before the column, counted from 1', () => {
  assert.deepEqual(sourceOf('AAAA,EACE;;AACA', 1, 1), { line: 1, col: 1 });
  assert.deepEqual(sourceOf('AAAA,EACE;;AACA', 1, 9), { line: 2, col: 3 });
  assert.equal(sourceOf('AAAA,EACE;;AACA', 2, 1), null);
  assert.deepEqual(sourceOf('AAAA,EACE;;AACA', 3, 5), { line: 3, col: 3 });
  assert.deepEqual(sourceOf('AAgCA;AADA', 2, 1), { line: 32, col: 1 }, '32 lines down, one up');
});

test('the module is asked for again and its map read; without a map there is no place', async (t) => {
  const map = { mappings: ';;AACA', sourcesContent: ['const a = 1;\n  стена.x();\n'] };
  const code = `import "x";\n\nwall();\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}`;
  const served = { 'http://h/scenes/a.ts?t=1': code, 'http://h/scenes/b.ts': 'plain' };
  t.mock.method(globalThis, 'fetch', async (url) => new Response(served[url]));
  assert.deepEqual(await placeInSource({ url: 'http://h/scenes/a.ts?t=1', file: 'scenes/a.ts', line: 3, col: 1 }), { file: 'scenes/a.ts', line: 2, col: 1, text: 'стена.x();' });
  assert.equal(await placeInSource({ url: 'http://h/scenes/b.ts', file: 'scenes/b.ts', line: 3, col: 1 }), null);
});
