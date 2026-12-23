// Whether a tool module was started as a program: the same answer however the path in argv was written.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

const self = fileURLToPath(import.meta.url);

test('a module is the program when argv names it, also with another case of the drive letter on Windows', () => {
  assert.equal(isMain(import.meta.url, [process.execPath, self]), true);
  if (process.platform === 'win32') {
    const flipped = /^[A-Z]:/.test(self) ? self[0].toLowerCase() + self.slice(1) : self[0].toUpperCase() + self.slice(1);
    assert.equal(isMain(import.meta.url, [process.execPath, flipped]), true);
  }
  assert.equal(isMain(import.meta.url, [process.execPath]), false);
  assert.equal(isMain(import.meta.url, [process.execPath, fileURLToPath(new URL('./run.mjs', import.meta.url))]), false);
});

test('the tools started from the command line ask isMain, never compare the URL as it is', () => {
  for (const tool of ['new-scene.mjs', 'build.mjs', 'run.mjs']) {
    const text = readFileSync(new URL(`./${tool}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /import\.meta\.url === pathToFileURL\(process\.argv\[1\]\)/, tool);
    assert.match(text, /isMain\(import\.meta\.url\)/, tool);
  }
});
