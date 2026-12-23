// tools/lang.mjs: which texts go through t(), and what is wrong between them and the dictionaries.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { phrasesOf, problems, readAll, textsOf, wordsProblems } from './lang.mjs';

const read = (source) => textsOf(ts, source);
const check = (sources, o = {}) => problems({
  texts: new Map(Object.entries(sources).map(([f, s]) => [f, read(s)])), common: {}, gm: {}, ready: [], ...o,
});

test('a string and a template in t() are keys, the rest of the Russian texts are not', () => {
  const r = read("const a = t('Войти');\nconst b = t`Хиты ${v.hp} из ${t('много')}`;\nconst c = 'Выйти';\nconst d = html`<b title=\"Имя\">${n}</b>`;\nconst e = 'ok';");
  assert.deepEqual(r.keys, [{ line: 1, key: 'Войти' }, { line: 2, key: 'Хиты {0} из {1}' }, { line: 2, key: 'много' }]);
  assert.deepEqual(r.bare.map((b) => b.line), [3, 4]);
});

test('a comment, the console and a line marked «lang: as is» are left alone', () => {
  assert.deepEqual(read("// Войти\nconsole.warn('Сбой', `сбой ${x}`);\nconst n = 'Русский'; // lang: as is\n"), { keys: [], bare: [] });
  assert.deepEqual(read("// jokes (lang: the whole file as is)\nconst a = ['Шутка', 'Ещё'];"), { keys: [], bare: [] });
});

test('a file declared ready may have neither a bare text nor one without a translation; another may', () => {
  const sources = { 'engine/a.ts': "t('Войти'); f('Выйти');", 'engine/b.ts': "f('Ещё');" };
  assert.deepEqual(check(sources), []);
  const found = check(sources, { ready: ['engine/a.ts'] });
  assert.equal(found.length, 2);
  assert.match(found[0], /engine\/a\.ts:1 {2}не в t\(\): «Выйти»/);
  assert.match(found[1], /нет перевода: «Войти»/);
  assert.equal(check(sources, { ready: ['engine/'] }).length, 3);
});

test('a translation whose Russian text has changed is named, unless the server says that text', () => {
  const common = { 'Войти': 'Enter', 'Старое': 'Old', 'Этой двери больше нет.': 'Gone.' };
  const found = check({ 'engine/a.ts': "t('Войти')" }, { common, spoken: new Set(['Этой двери больше нет.']) });
  assert.equal(found.length, 1);
  assert.match(found[0], /больше нет: «Старое»/);
  const said = phrasesOf(ts, 'fail(`хитов ${v.hp} из ${v.max}, ${n > 1 ? "много" : "мало"}`)');
  assert.deepEqual(said, ['хитов {0} из {1}, {2}', 'много', 'мало']);
  assert.deepEqual(check({ 'engine/a.ts': '' }, { common: { 'хитов {0} из {1}, {2}': '{0} of {1}, {2}' }, spoken: new Set(said) }), []);
});

test('a word of the GM\'s page alone does not belong in the dictionary the players get', () => {
  const sources = { 'engine/gm/a.ts': "t('Засада')", 'engine/a.ts': "t('Войти')", 'engine2d/gm/b.ts': "t('Войти')" };
  const found = check(sources, { common: { 'Засада': 'Ambush', 'Войти': 'Enter' } });
  assert.equal(found.length, 1);
  assert.match(found[0], /текст ведущего в общем словаре.*«Засада»/);
  assert.match(check(sources, { common: { 'Войти': 'Enter' }, gm: { 'Войти': 'Enter', 'Засада': 'Ambush' } })[0], /есть и в словаре ведущего: «Войти»/);
  // and the other way round: a public file does not see the GM's words
  assert.match(check({ 'engine/a.ts': "t('Засада')" }, { gm: { 'Засада': 'Ambush' }, ready: ['engine/a.ts'] })[0], /нет перевода/);
});

test('an empty translation and a lost or invented value are named; one that chooses its word may leave the ending out', () => {
  assert.deepEqual(wordsProblems({ 'не больше {0} {1}': 'up to {0} {0|figure|figures}', 'Хиты {0} из {1}': '{1}, {0}' }), []);
  assert.equal(wordsProblems({ 'Войти': ' ' }).length, 1);
  assert.equal(wordsProblems({ 'Раунд {0}': 'Round' }).length, 1);
  assert.equal(wordsProblems({ 'Раунд {0}': 'Round {0} of {1}' }).length, 1);
});

test('the dictionaries of the project agree with its code', async () => {
  assert.deepEqual(problems(await readAll()), []);
});
