// The language of a page and the function that gives its words.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELP } from './help.ts';
import { chooseLang, createT, lang, t } from './i18n.ts';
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
