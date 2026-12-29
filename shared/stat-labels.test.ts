import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createT } from './i18n.ts';
import { EN } from './lang/en.ts';
import { keptStatLabels, ownStatLabels, shownStatLabels, typedStatLabels } from './stat-labels.ts';

const english = createT(() => EN);
const BEGUN_RU = ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'];
const BEGUN_EN = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];

test('a table begun in English and switched to Russian shows the Russian names of the stats, and the other way round', () => {
  assert.deepEqual(shownStatLabels(BEGUN_EN), BEGUN_RU, 'a Russian page');
  assert.deepEqual(shownStatLabels(BEGUN_EN, false, english), BEGUN_EN);
  assert.deepEqual(shownStatLabels(BEGUN_RU), BEGUN_RU);
  assert.deepEqual(shownStatLabels(BEGUN_RU, false, english), BEGUN_EN);
});

test('names the game master typed stay as typed, even one of them among the starting ones', () => {
  const own = ['Мощь', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
  assert.deepEqual(shownStatLabels(own), own);
  assert.deepEqual(shownStatLabels(['STR', 'DEX', 'CON', 'INT', 'WIS', 'Дух']), ['STR', 'DEX', 'CON', 'INT', 'WIS', 'Дух']);
  assert.deepEqual(shownStatLabels([]), []);
});

test('the English set typed by the game master on purpose stays English on a Russian page, once the campaign says it is his', () => {
  assert.deepEqual(shownStatLabels(BEGUN_EN, true), BEGUN_EN);
  assert.deepEqual(shownStatLabels(BEGUN_RU, true, english), BEGUN_RU);
});

test('an English page of a Russian table: a name typed and then typed back as the page showed it leaves the table untouched', () => {
  // the page showed STR, the GM typed MIGHT
  const typed = typedStatLabels(BEGUN_RU, 0, 'MIGHT', 'ru', english);
  assert.deepEqual(typed, ['MIGHT', ...BEGUN_RU.slice(1)]);
  const first = keptStatLabels(BEGUN_RU, false, typed, 'ru');
  assert.deepEqual(first, { labels: typed, own: true });
  // and STR again: it is the table's own СИЛ, the names follow the language of a page as before
  const back = typedStatLabels(first.labels, 0, 'STR', 'ru', english);
  assert.deepEqual(back, BEGUN_RU);
  const second = keptStatLabels(first.labels, first.own, back, 'ru');
  assert.deepEqual(second, { labels: BEGUN_RU, own: false });
  assert.deepEqual(shownStatLabels(second.labels, second.own, english), BEGUN_EN, 'all six are English on this page again');
});

test('a table begun in Russian and switched to English: one name typed leaves the other five English, typed back it is untouched', () => {
  // the file keeps the Russian set unmarked, every English page shows STR…CHA
  const typed = typedStatLabels(BEGUN_RU, 0, 'MIGHT', 'en', english);
  const first = keptStatLabels(BEGUN_RU, false, typed, 'en');
  assert.deepEqual(first, { labels: ['MIGHT', ...BEGUN_EN.slice(1)], own: true });
  assert.deepEqual(shownStatLabels(first.labels, first.own, english), ['MIGHT', ...BEGUN_EN.slice(1)]);
  const second = keptStatLabels(first.labels, first.own, typedStatLabels(first.labels, 0, 'STR', 'en', english), 'en');
  assert.deepEqual(second, { labels: BEGUN_EN, own: false });
  // the same on a Russian page of that table, where the field showed СИЛ
  const ru = keptStatLabels(first.labels, first.own, typedStatLabels(first.labels, 0, 'СИЛ', 'en'), 'en');
  assert.deepEqual(ru, { labels: BEGUN_EN, own: false });
});

test('Russian names typed on purpose on an English table stay the GM\'s own, one field after another', () => {
  let now = { labels: [...BEGUN_EN], own: false };
  for (const [i, name] of BEGUN_RU.entries()) now = keptStatLabels(now.labels, now.own, typedStatLabels(now.labels, i, name, 'en', english), 'en');
  assert.deepEqual(now, { labels: BEGUN_RU, own: true });
  assert.deepEqual(shownStatLabels(now.labels, now.own, english), BEGUN_RU);
});

test('a name of the GM\'s own typed into an untouched table marks it, and a name that is not the shown one goes as typed', () => {
  assert.deepEqual(typedStatLabels(BEGUN_RU, 5, 'Дух', 'ru'), [...BEGUN_RU.slice(0, 5), 'Дух']);
  assert.deepEqual(keptStatLabels(BEGUN_RU, false, [...BEGUN_RU.slice(0, 5), 'Дух'], 'ru'), { labels: [...BEGUN_RU.slice(0, 5), 'Дух'], own: true });
  assert.deepEqual(keptStatLabels(BEGUN_RU, false, BEGUN_RU, 'ru'), { labels: BEGUN_RU, own: false });
});

// A campaign written before the mark existed keeps the names its GM typed without it.
const OLD_ALL = ['МОЩЬ', 'ПРОВ', 'ТЕЛО', 'УМ', 'ВОЛЯ', 'ШАРМ'];
const OLD_ONE_RU = ['МОЩЬ', ...BEGUN_RU.slice(1)];
const OLD_ONE_EN = ['MIGHT', ...BEGUN_EN.slice(1)];

test('only the whole starting set of one of the languages is untouched without the mark', () => {
  assert.deepEqual([BEGUN_RU, BEGUN_EN].map((l) => ownStatLabels(l)), [false, false]);
  assert.deepEqual([OLD_ALL, OLD_ONE_RU, OLD_ONE_EN, BEGUN_RU.slice(1), []].map((l) => ownStatLabels(l)), [true, true, true, true, true]);
  assert.equal(ownStatLabels(BEGUN_RU, true), true);
});

test('an old file with the GM\'s own names and no mark: every page shows them as written, the starting ones among them too', () => {
  for (const file of [OLD_ALL, OLD_ONE_RU, OLD_ONE_EN]) {
    assert.deepEqual(shownStatLabels(file), file, 'a Russian page');
    assert.deepEqual(shownStatLabels(file, false, english), file, 'an English page');
  }
});

test('an old file with the GM\'s own names and no mark: one name changed from either page of either table leaves the other five', () => {
  for (const file of [OLD_ALL, OLD_ONE_RU, OLD_ONE_EN]) {
    for (const table of ['ru', 'en'] as const) {
      for (const say of [undefined, english]) {
        const sent = typedStatLabels(file, 1, 'ЛВК', table, say);
        const want = file.map((l, i) => (i === 1 ? 'ЛВК' : l));
        assert.deepEqual(sent, want);
        assert.deepEqual(keptStatLabels(file, false, sent, table), { labels: want, own: true }, `${file.join(' ')} on a table of ${table}`);
        assert.deepEqual(shownStatLabels(want, true, say), want);
      }
    }
  }
});

test('an old file with one name of the GM\'s own: typed back into the starting name of the table it is untouched, of the other language it is as typed', () => {
  // Russian table: СИЛ from a Russian page, STR from an English one where СИЛ would read STR
  assert.deepEqual(keptStatLabels(OLD_ONE_RU, false, typedStatLabels(OLD_ONE_RU, 0, 'СИЛ', 'ru'), 'ru'), { labels: BEGUN_RU, own: false });
  assert.deepEqual(keptStatLabels(OLD_ONE_RU, false, typedStatLabels(OLD_ONE_RU, 0, 'STR', 'ru', english), 'ru'), { labels: BEGUN_RU, own: false });
  // English table with the Russian names kept on purpose: СИЛ typed on a Russian page is СИЛ, not STR among Russian names
  const sent = typedStatLabels(OLD_ONE_RU, 0, 'СИЛ', 'en');
  assert.deepEqual(sent, BEGUN_RU);
  assert.deepEqual(keptStatLabels(OLD_ONE_RU, false, sent, 'en'), { labels: BEGUN_RU, own: true });
  // and the English one of an English table
  assert.deepEqual(keptStatLabels(OLD_ONE_EN, false, typedStatLabels(OLD_ONE_EN, 0, 'STR', 'en', english), 'en'), { labels: BEGUN_EN, own: false });
  assert.deepEqual(keptStatLabels(OLD_ONE_EN, false, typedStatLabels(OLD_ONE_EN, 0, 'СИЛ', 'en'), 'en'), { labels: BEGUN_EN, own: false });
});
