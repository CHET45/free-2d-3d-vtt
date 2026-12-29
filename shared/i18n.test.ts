// The language of a page and the function that gives its words.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELP } from './help.ts';
import { EN_GM } from '../engine/gm/lang/en.ts';
import { afterColon, chooseLang, createHeard, createT, lang, ownLang, t, tableLangStep } from './i18n.ts';
import { EN_CHECKS } from './lang/checks-en.ts';
import { EN } from './lang/en.ts';
import { HELP_EN } from './lang/help-en.ts';

test('the address names the language, then the browser, then the page, then it is Russian', () => {
  assert.equal(chooseLang({ search: '?lang=en', kept: 'ru', page: 'ru' }), 'en');
  assert.equal(chooseLang({ search: '?debug', kept: 'en', page: 'ru' }), 'en');
  assert.equal(chooseLang({ search: '', kept: null, page: 'en' }), 'en');
  assert.equal(chooseLang({ search: '?lang=xx', kept: 'de', page: '' }), 'ru');
  assert.equal(chooseLang({}), 'ru');
});

test('a text without a translation stays Russian, a translation puts the values where it wants them', () => {
  const en = createT(() => ({ 'Войти': 'Enter', 'Хиты {0} из {1}': '{1} in all, {0} left', 'не больше {0} {1}': 'up to {0} {0|figure|figures}' }));
  assert.equal(en('Войти'), 'Enter');
  assert.equal(en('Выйти'), 'Выйти');
  assert.equal(en`Хиты ${3} из ${10}`, '10 in all, 3 left');
  assert.equal(en`Раунд ${2}`, 'Раунд 2');
  assert.equal(en`не больше ${1} ${'фигурки'}`, 'up to 1 figure');
  assert.equal(en`не больше ${4} ${'фигурок'}`, 'up to 4 figures');
  assert.equal(en('constructor'), 'constructor', 'only the words of the dictionary itself');
});

test('a value is never read as a place for a value', () => {
  assert.equal(createT(() => null)`игрок: ${'{0} $& {1}'}`, 'игрок: {0} $& {1}');
  const en = createT(() => ({ 'игрок: {0}': 'player: {0}', '{0} и {1}': '{0} and {1}' }));
  assert.equal(en`игрок: ${'{0} $&'}`, 'player: {0} $&');
  assert.equal(en`${'{1}'} и ${'Аня'}`, '{1} and Аня');
});

test('a sentence of the server is known by its text or by the phrase it was made from', () => {
  const en = createHeard(() => EN);
  assert.equal(en('такого счётчика нет'), 'there is no such counter');
  assert.equal(en('больше 100 кубиков за один бросок'), 'more than 100 dice in one roll');
  assert.equal(en('бросок не дальше 18 м: здесь 20,5'), 'a throw goes no farther than 18 m: here 20,5');
  assert.equal(en('Созидание: «Удача {0}»'), 'Construction: “Удача {0}”', 'a name stays as it is');
  assert.equal(en('у этого объекта\nнет ничего такого'), 'у этого объекта\nнет ничего такого');
  assert.equal(createHeard(() => null)('такого счётчика нет'), 'такого счётчика нет');
});

test('a sentence after a colon begins small, in both languages', () => {
  assert.deepEqual(['Файл повреждён', 'В модели', 'GLB пуст', 'уже так'].map(afterColon), ['файл повреждён', 'в модели', 'GLB пуст', 'уже так']);
  const en = createHeard(() => ({ 'Не сделан: {0}.': 'Not made: {0}.', 'Файл не похож на GLB': 'This is no GLB file' }));
  assert.equal(en('Не сделан: файл не похож на GLB.'), 'Not made: this is no GLB file.');
  assert.equal(en('Не сделан: другое.'), 'Not made: другое.');
});

test('a phrase with little text of its own takes no sentence for itself, the longer phrase goes first', () => {
  const en = createHeard(() => ({ '{0}: {1}': 'WRONG', 'нет счётчика {0}': 'no counter {0}', 'у героя нет счётчика {0}': 'the hero has no counter {0}' }));
  assert.equal(en('стол: закрыт'), 'стол: закрыт');
  assert.equal(en('у героя нет счётчика Удача'), 'the hero has no counter Удача');
  assert.equal(en('хиты (2 из 5) [a]'), 'хиты (2 из 5) [a]');
});

test('the place of a fault in a file stays as it is, the sentence after it is known whole', () => {
  const en = createHeard(() => ({ '{0}, а здесь {1}': '{0}, here {1}', 'число от {0} до {1}, а здесь {2}': 'a number from {0} to {1}, here {2}', 'файл с ошибками': 'a file with errors' }));
  for (const place of ['/things/0/hp: ', 'character.json: ', 'campaign/tables/yard.json:3:4 /turn [range] ', '  characters/a.json [range] ']) {
    assert.equal(en(`${place}число от 1 до 9, а здесь 12`), `${place}a number from 1 to 9, here 12`);
  }
  assert.equal(en('basin: файл с ошибками'), 'basin: a file with errors');
  assert.equal(en('character.json: чаша [a]'), 'character.json: чаша [a]');
});

test('a number with its unit is known; a word before that unit is no number', () => {
  const en = createHeard(() => ({ '{0} кг': '{0} kg', '{0} байт': '{0} bytes' }));
  assert.equal(en('1,5 кг'), '1,5 kg');
  assert.equal(en('300 байт'), '300 bytes');
  assert.equal(en('ровно кг'), 'ровно кг');
});

test('every phrase of the checks of files, filled in, is found again as its own translation', () => {
  const dict = { ...EN, ...EN_GM, ...EN_CHECKS };
  const en = createHeard(() => dict);
  const filled = (s: string) => createT(() => null)(s).replace(/\{(\d+)(\|[^}]*)?\}/g, (_, n, forms) => (forms ? '' : `${Number(n) + 5}`));
  for (const [key, text] of Object.entries(EN_CHECKS)) {
    if (/\{\d+\|/.test(text)) continue;
    assert.equal(en(filled(key)), filled(text), key);
  }
});

test('a label in the English «i» marks is a word of the English screen', () => {
  const words = new Set(Object.values(EN).map((w) => w.toLowerCase()));
  const lines = Object.values(HELP_EN).flatMap((h) => Object.values(h));
  for (const label of lines.flatMap((l) => [...l.matchAll(/“([^”]+)”/g)].map((m) => m[1]))) assert.ok(words.has(label.toLowerCase()), label);
});

test('under Node, where the server and the tests run, everything is Russian', () => {
  assert.equal(lang(), 'ru');
  assert.equal(t('Войти'), 'Войти');
  assert.equal(t`Хиты ${1} из ${2}`, 'Хиты 1 из 2');
});

test('every «i» mark of the sheet has its English text, with the same lines, and nothing else does', () => {
  const sheet = Object.keys(HELP).filter((k) => /^(sheet|spell)\./.test(k));
  assert.deepEqual(Object.keys(HELP_EN).sort(), sheet.sort());
  for (const [key, help] of Object.entries(HELP_EN)) {
    assert.deepEqual(Object.keys(help).sort(), Object.keys(HELP[key as keyof typeof HELP]).sort(), key);
    for (const line of Object.values(help)) assert.ok(line.trim(), key);
  }
});

test('an open page follows a new language of the table only when its browser chose none', () => {
  const player = { page: 'en', table: 'ru', own: false, tv: false } as const;
  assert.equal(tableLangStep(player), 'offer');
  // his own choice is stronger than the table's, on a television as well
  assert.equal(tableLangStep({ ...player, own: true }), 'stay');
  assert.equal(tableLangStep({ ...player, own: true, tv: true }), 'stay');
  assert.equal(tableLangStep({ ...player, table: 'en' }), 'stay');
  // said no to Russian: not asked again, until the table goes for another language
  assert.equal(tableLangStep({ ...player, refused: 'ru' }), 'stay');
  assert.equal(tableLangStep({ page: 'ru', table: 'en', own: false, tv: false, refused: 'ru' }), 'offer');
  // nobody presses a button on a television: it starts anew, once for a language
  assert.equal(tableLangStep({ ...player, tv: true }), 'reload');
  assert.equal(tableLangStep({ ...player, tv: true, tried: 'ru' }), 'stay');
  assert.equal(tableLangStep({ ...player, tv: true, tried: 'en' }), 'reload');
  // under Node no browser has chosen anything
  assert.equal(ownLang(), false);
});
