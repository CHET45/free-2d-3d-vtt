import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

/** What the window speaks on a computer of this language; `said`: VTT_LANG. */
function spoken(campaign, computer, said) {
  const tool = new URL('./first-language.mjs', import.meta.url).href;
  const code = `const real = Intl.DateTimeFormat; Intl.DateTimeFormat = () => ({ resolvedOptions: () => ({ ...real().resolvedOptions(), locale: ${JSON.stringify(computer)} }) });
    const { tableLanguage } = await import(${JSON.stringify(tool)}); process.stdout.write(tableLanguage(${JSON.stringify(campaign)}));`;
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, VTT_LANG: said ?? '' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('the window speaks the language of the campaign: one in use that names none is Russian on any computer', (t) => {
  // as 0.1.0 left it: the settings of a Russian table with no word about the language
  const old = folder(t);
  writeFileSync(file(old), '{"v":1,"title":"Старая"}');
  assert.equal(spoken(old, 'en-US'), 'ru');
  assert.equal(spoken(old, 'en-US', 'en'), 'en');
  // played, and nobody has opened the settings
  const bare = folder(t);
  mkdirSync(join(bare, 'tables'));
  writeFileSync(join(bare, 'tables', 'example.json'), '{}');
  assert.equal(spoken(bare, 'en-US'), 'ru');
  assert.equal(spoken(folder(t), 'en-US'), 'en');
  assert.equal(spoken(folder(t), 'ru-RU'), 'ru');
  writeFileSync(file(old), '{"v":1,"lang":"en"}');
  assert.equal(spoken(old, 'ru-RU'), 'en');
});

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
