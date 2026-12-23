import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseSettingsFile } from '../shared/validate/settings.ts';
import { firstLanguage, languageOf } from './first-language.mjs';

const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'first-lang-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const file = (dir) => join(dir, 'settings.json');

test('the language comes from the computer', () => {
  assert.equal(languageOf('ru-RU'), 'ru');
  assert.equal(languageOf('uk'), 'ru');
  assert.equal(languageOf('en-US'), 'en');
  assert.equal(languageOf('de-DE'), 'en');
});

test('a new campaign on an English computer begins in English, with a file the server reads', async (t) => {
  const dir = folder(t);
  assert.equal(await firstLanguage(dir, 'en'), true);
  const read = parseSettingsFile(JSON.parse(readFileSync(file(dir), 'utf8')));
  assert.equal(read.ok, true, JSON.stringify(read.issues));
  assert.equal(read.value.lang, 'en');
  assert.equal(read.value.statLabels[0], 'STR');
});

test('a Russian computer writes nothing, and a campaign in use stays as it is', async (t) => {
  const dir = folder(t);
  assert.equal(await firstLanguage(dir, 'ru'), false);
  mkdirSync(join(dir, 'tables'));
  writeFileSync(join(dir, 'tables', 'example.json'), '{}');
  assert.equal(await firstLanguage(dir, 'en'), false);
  assert.equal(existsSync(file(dir)), false);
  const own = folder(t);
  writeFileSync(file(own), '{"v":1,"title":"Моя"}');
  assert.equal(await firstLanguage(own, 'en'), false);
  assert.equal(readFileSync(file(own), 'utf8'), '{"v":1,"title":"Моя"}');
});
