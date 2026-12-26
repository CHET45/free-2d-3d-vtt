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

test('a file that only says its texts needs no t(), but each has its English: whole, line by line, or after a number', () => {
  const words = { 'файла {0} нет': 'no file {0}', 'Готово.': 'Done.', '{0} байт': '{0} bytes', 'всего {0}': '{0} in all' };
  const o = { speaks: ['server/'], spoken: new Set(Object.keys(words)), more: [{ name: 'checks', words }] };
  const source = "fail(`файла ${f} нет`); say(`  Готово.\\n  всего ${n}`); const unit = 'байт'; const plain = 'ok';";
  assert.deepEqual(check({ 'server/a.ts': source }, o), []);
  const found = check({ 'server/a.ts': "\nfail('файл закрыт')", 'tools/other.mjs': "say('Привет')" }, o);
  assert.equal(found.length, 1);
  assert.match(found[0], /server\/a\.ts:2 {2}нет перевода: «файл закрыт»/);
});

test('an answer a player gets has its English in the public dictionary, not in those of the GM; «lang: gm» is an answer to the GM', () => {
  const words = { 'дверь закрыта': 'the door is closed', 'Сбой записи': 'Write failed', 'лист больше {0} байт': 'over {0} bytes', 'нет такой заготовки': 'no such encounter' };
  const o = { speaks: ['server/', 'shared/'], toPlayer: ['server/a.ts', 'shared/c.ts'], gm: words, spoken: new Set(Object.keys(words)) };
  const source = "return { ok: false, msg: 'дверь закрыта' };\nlog('Сбой записи');\nreturn badInput('/x', 'limit', `лист больше ${n} байт`);\nreturn { msg: 'нет такой заготовки' }; // lang: gm";
  const found = check({ 'server/a.ts': source, 'server/b.ts': source }, o);
  assert.equal(found.length, 2);
  assert.match(found[0], /server\/a\.ts:1 .*ответ игроку.*«дверь закрыта»/);
  assert.match(found[1], /server\/a\.ts:3 .*«лист больше/);
  assert.equal(check({ 'shared/c.ts': "const units = ['дверь закрыта'];" }, o).length, 1, 'every text of a check');
  const { 'Сбой записи': log, 'нет такой заготовки': gm, ...common } = words;
  assert.deepEqual(check({ 'server/a.ts': source }, { ...o, common, gm: { 'Сбой записи': log, 'нет такой заготовки': gm } }), []);
});

test('a dictionary of one part serves its files alone; two on one screen hold no phrase twice, one apart may', () => {
  const part = (o) => [{ name: 'diag', words: { 'Кадров': 'Frames' }, files: /^engine\/perf\//, ...o }];
  const ready = ['engine/'];
  assert.deepEqual(check({ 'engine/perf/a.ts': "t('Кадров')" }, { ready, more: part() }), []);
  assert.match(check({ 'engine/perf/a.ts': "t('Кадров')", 'engine/b.ts': "t('Кадров')" }, { ready, more: part() })[0], /engine\/b\.ts:1 {2}нет перевода/);
  const both = { ready, common: { 'Кадров': 'Frames' } };
  assert.match(check({ 'engine/perf/a.ts': "t('Кадров')" }, { ...both, more: part() })[0], /diag {2}есть и в shared\/lang\/en\.ts/);
  assert.deepEqual(check({ 'engine/perf/a.ts': "t('Кадров')" }, { ...both, more: part({ apart: true }) }), []);
});

test('the workshop, which its author opens as a page of the GM\'s kind, sees the GM\'s words; a public page does not', () => {
  const o = { ready: ['engine/'], gm: { 'Засада': 'Ambush' } };
  assert.deepEqual(check({ 'engine/workshop/a.ts': "t('Засада')" }, o), []);
  assert.equal(check({ 'engine/shell/a.ts': "t('Засада')" }, o).length, 1);
});

test('no folder that shows text is left out, but for two files named one by one', async () => {
  const { ready, speaks } = await readAll();
  assert.deepEqual(ready.filter((r) => r.startsWith('!')), ['!engine/gm/table/defects-data.ts', '!engine/table/tokens/debug.ts']);
  for (const folder of ['engine/', 'engine2d/', 'pages/']) assert.ok(ready.includes(folder), folder);
  for (const folder of ['shared/', 'server/', 'tools/']) assert.ok(speaks.includes(folder), folder);
});

test('the dictionaries of the project agree with its code', async () => {
  assert.deepEqual(problems(await readAll()), []);
});
