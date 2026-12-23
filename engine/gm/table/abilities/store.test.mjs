// The entries of the abilities tab: derived from the GM's ability views and the file problems, searched, filtered,
// ordered, counted for the chips and for the tab's badge.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ability, fakeStore, problem } from './fixtures.mjs';

const { createEntryStore, deriveEntries, filterCounts, filterEntries, tabBadge } = await import('./store.ts');

const ids = (list) => list.map((e) => e.id);

test('an entry joins the view of an ability with the problems of its file', () => {
  const list = deriveEntries([ability('bolt'), ability('wave')], [problem('wave'), problem('gone', { serving: 'nothing' })]);
  const bolt = list.find((e) => e.id === 'bolt');
  const wave = list.find((e) => e.id === 'wave');
  const gone = list.find((e) => e.id === 'gone');
  assert.equal(bolt.broken, false);
  assert.equal(bolt.file, 'abilities/bolt.json');
  assert.equal(wave.broken, true);
  assert.equal(wave.ability.id, 'wave');
  assert.equal(gone.ability, null, 'a file that never validated exists only as a problem');
  assert.equal(gone.broken, true);
  assert.equal(gone.file, 'abilities/gone.json');
});

test('a warning does not make a file broken, and problems of other collections are not abilities', () => {
  const list = deriveEntries([ability('bolt')], [
    problem('bolt', { level: 'warn' }),
    problem('anya', { file: 'characters/anya.json', entity: { collection: 'characters', id: 'anya' } }),
    problem('x', { entity: null }),
  ]);
  assert.deepEqual(ids(list), ['bolt']);
  assert.equal(list[0].broken, false);
  assert.equal(list[0].problems.length, 1);
});

test('open remarks are counted, resolved ones are not', () => {
  const [e] = deriveEntries([ability('bolt', { remarks: [{ at: 1, text: 'a', done: false }, { at: 2, text: 'b', done: true }, { at: 3, text: 'c', done: false }] })], []);
  assert.equal(e.openRemarks, 2);
});

test('broken files come first, then drafts with open remarks, then by name', () => {
  const open = [{ at: 1, text: 'медленнее', done: false }];
  const list = deriveEntries([
    ability('a', { name: 'Ярость' }),
    ability('b', { name: 'Барьер', effective: 'approved', status: 'approved', remarks: open }),
    ability('c', { name: 'Вспышка', remarks: open }),
    ability('d', { name: 'Абсолют' }),
    ability('e', { name: 'Гроза' }),
  ], [problem('e'), problem('f', { serving: 'nothing' })]);
  // the Russian order puts Cyrillic names before the Latin file name of «f»
  assert.deepEqual(ids(filterEntries(list, '', 'all')), ['e', 'f', 'c', 'd', 'b', 'a']);
});

test('search looks at name, id, description, cost and source, in any letter case', () => {
  const list = deriveEntries([
    ability('bolt', { name: 'Проклятый снаряд' }),
    ability('wave', { name: 'Волна', description: 'Сносит всех ПЕРЕД собой' }),
    ability('slam', { name: 'Удар', cost: '3 ПЭ, действие' }),
    ability('nail', { name: 'Гвозди', source: 'https://example.org/rules/nails' }),
  ], [problem('broken-thing', { serving: 'nothing' })]);
  assert.deepEqual(ids(filterEntries(list, 'снаряд', 'all')), ['bolt']);
  assert.deepEqual(ids(filterEntries(list, 'перед', 'all')), ['wave']);
  assert.deepEqual(ids(filterEntries(list, 'пэ', 'all')), ['slam']);
  assert.deepEqual(ids(filterEntries(list, 'RULES/NAILS', 'all')), ['nail']);
  assert.deepEqual(ids(filterEntries(list, 'SLAM', 'all')), ['slam']);
  assert.deepEqual(ids(filterEntries(list, 'broken', 'all')), ['broken-thing'], 'a file without a version is found by its name');
  assert.deepEqual(ids(filterEntries(list, '  ', 'all')).length, 5);
});

test('the letter ё matches е in a search', () => {
  const list = deriveEntries([ability('a', { name: 'Тёмный рывок' })], []);
  assert.deepEqual(ids(filterEntries(list, 'темный', 'all')), ['a']);
});

test('each chip keeps the entries of its kind, and counts them', () => {
  const open = [{ at: 1, text: 'x', done: false }];
  const list = deriveEntries([
    ability('d1'),
    ability('d2', { remarks: open }),
    ability('ok', { effective: 'approved', status: 'approved' }),
    ability('ch', { effective: 'changed', status: 'approved' }),
  ], [problem('d1'), problem('none', { serving: 'nothing' })]);
  assert.deepEqual(ids(filterEntries(list, '', 'draft')), ['d1', 'd2']);
  assert.deepEqual(ids(filterEntries(list, '', 'approved')), ['ok']);
  assert.deepEqual(ids(filterEntries(list, '', 'changed')), ['ch']);
  assert.deepEqual(ids(filterEntries(list, '', 'remarks')), ['d2']);
  assert.deepEqual(ids(filterEntries(list, '', 'broken')), ['none', 'd1']);
  assert.deepEqual(filterCounts(list), { all: 5, draft: 2, approved: 1, changed: 1, remarks: 1, broken: 2 });
});

test('the badge says «!» while a file is broken, else how many drafts were never opened', () => {
  const drafts = deriveEntries([ability('a'), ability('b'), ability('c', { effective: 'approved', status: 'approved' })], []);
  assert.equal(tabBadge(drafts, new Set()), '2');
  assert.equal(tabBadge(drafts, new Set(['a'])), '1');
  assert.equal(tabBadge(drafts, new Set(['a', 'b'])), '');
  assert.equal(tabBadge(deriveEntries([ability('a')], [problem('a')]), new Set(['a'])), '!');
  assert.equal(tabBadge(deriveEntries([ability('a')], [problem('a', { level: 'warn' })]), new Set(['a'])), '');
});

test('the entry store follows the table store and tells which ids changed', () => {
  const store = fakeStore({ abilities: [ability('a')] });
  const entries = createEntryStore(store);
  const heard = [];
  const off = entries.onChange((changed) => heard.push(changed));
  assert.deepEqual(ids(entries.entries()), ['a']);
  const first = entries.entries();
  assert.equal(entries.entries(), first, 'nothing changed: the same list');

  store.state.abilities = [ability('a'), ability('b')];
  store.emit('abilities', ['b']);
  assert.deepEqual(ids(entries.entries()), ['a', 'b']);
  assert.equal(entries.get('b').id, 'b');
  assert.equal(entries.get('zzz'), null);

  store.state.problems = [problem('a')];
  store.emit('problems');
  assert.equal(entries.get('a').broken, true);
  assert.deepEqual(heard, [['b'], null]);

  off();
  store.emit('abilities', ['a']);
  assert.equal(heard.length, 2);
  entries.dispose();
  assert.equal(store.listening(), 0);
});
