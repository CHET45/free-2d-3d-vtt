import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { EXCEPTIONS, jjkLeaks, objectFiles, packWords } from './jjk-guard.mjs';
import { ROOT } from './paths.mjs';

test('the guard finds the pack in identifiers and strings, not in comments or other words', () => {
  const src = [
    "// «Созидание» made it, cursed energy",
    "const memoryWorld = 1; /* MADE_COST */",
    "const a = o.traits['jjk.made'];",
    "const handMade = MADE_COST + isCursed + 'Созидания' + ' ПЭ';",
    "const url = 'http://x'; const memoChip = 2;",
  ].join('\n');
  assert.deepEqual(packWords(src).map((h) => `${h.line} ${h.word}`), [
    '3 made', '4 handMade', '4 MADE_COST', '4 isCursed', '4 Созидания', '4 ПЭ', '5 memoChip',
  ]);
  assert.deepEqual(packWords('.memo-chip { color: red } /* .made */', true).map((h) => h.word), ['memo']);
});

test('every exception names a file the guard reads, with a reason', () => {
  const files = new Set(objectFiles());
  for (const [f, why] of EXCEPTIONS) {
    assert.ok(existsSync(join(ROOT, f)) && files.has(f), `${f}: no such file of objects`);
    assert.ok(why.length > 10, `${f}: the reason is missing`);
  }
});

test('outside the jjk folders the code of objects names no word of the JJK pack', () => {
  assert.deepEqual(jjkLeaks(), []);
});

test('the things of the 2D map are read as the code of objects', () => {
  assert.ok(objectFiles().includes('engine2d/things.ts'));
});
