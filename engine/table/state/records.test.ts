// The records of a page (spec «Записи»): the diary entry of the session being played, the quick note's ops, the card a
// figurine makes, mentions, and the words the tab shows. Pure.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DiaryEntry, Person } from '../../../shared/model.ts';
import {
  SESSION_GAP_MS, bonusText, clockTime, currentEntry, dayLabel, entryHead, localDay, mentionsOf, nextSession, personFor, personHints, personsLeft,
  notesToPage, personOps, personLine, quickOps, readersText, sessionNow, splitMentions,
} from './records.ts';
import { ENERGY_WORDS } from './magic.ts';

const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
const entry = (id: string, session: number | null, date: string, quick: Array<[number, string]> = [], extra: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id, session, date, title: '', text: '', quick: quick.map(([t, text]) => ({ at: t, text })), vis: 'me', by: 'аня', ...extra,
});
const person = (id: string, char: string | null, name: string): Person => ({
  id, name, portrait: null, char, who: '', attitude: 'unknown', met: '', session: null, notes: '', tags: [], vis: 'me', by: 'аня',
});

test('a day and a time read as the page shows them: the local calendar day, «15 ноября», «21:31»', () => {
  assert.equal(localDay(at(15, 21, 31)), '2026-11-15');
  assert.equal(localDay(new Date(2026, 0, 5, 0, 5).getTime()), '2026-01-05');
  assert.equal(dayLabel('2026-11-15'), '15 ноября');
  assert.equal(dayLabel('2026-03-01'), '1 марта');
  assert.equal(dayLabel('вчера вечером'), 'вчера вечером', 'a date typed by hand stays as typed');
  assert.equal(dayLabel(''), '');
  assert.equal(clockTime(at(15, 9, 5)), '09:05');
});

test('the head of an entry: «Сессия 4 · 15 ноября», with an own title between them', () => {
  assert.equal(entryHead(entry('a', 4, '2026-11-15')), 'Сессия 4 · 15 ноября');
  assert.equal(entryHead(entry('a', 4, '2026-11-15', [], { title: 'Сессия 4' })), 'Сессия 4 · 15 ноября');
  assert.equal(entryHead(entry('a', 4, '2026-11-15', [], { title: 'Таверна' })), 'Сессия 4 · Таверна · 15 ноября');
  assert.equal(entryHead(entry('a', null, '', [], { title: '' })), 'Запись без номера');
});

test('the entry of the session being played: dated today, or written into within the last hours (a session past midnight)', () => {
  const now = at(17, 21, 40);
  assert.equal(currentEntry([], now), null);
  assert.equal(currentEntry([entry('old', 3, '2026-11-08')], now), null);
  assert.equal(currentEntry([entry('old', 3, '2026-11-08'), entry('today', 4, '2026-11-17')], now)?.id, 'today');
  // past midnight the evening's entry is still the session's while its last line is fresh
  const late = at(18, 0, 40);
  const evening = entry('eve', 4, '2026-11-17', [[at(17, 23, 55), 'люк']]);
  assert.equal(currentEntry([evening], late)?.id, 'eve');
  assert.equal(currentEntry([evening], at(17, 23, 55) + SESSION_GAP_MS + 1), null);
  // the newest of several that qualify
  assert.equal(currentEntry([entry('a', 4, '2026-11-17'), entry('b', 5, '2026-11-17')], now)?.id, 'b');
});

test('the number of a new session follows the highest one there is; a card takes the number of the session being played', () => {
  assert.equal(nextSession([]), 1);
  assert.equal(nextSession([entry('a', 3, ''), entry('b', null, ''), entry('c', 1, '')]), 4);
  const now = at(17, 21);
  assert.equal(sessionNow([entry('a', 3, '2026-11-08')], now), 4);
  assert.equal(sessionNow([entry('a', 3, '2026-11-08'), entry('b', 4, '2026-11-17')], now), 4);
});

test('the campaign number overrides diary defaults without changing historical or manually edited numbers', () => {
  const diary = [entry('old', 50, '2026-11-17')];
  assert.equal(sessionNow(diary, at(17, 21), 8), 8);
  assert.equal(nextSession(diary, 8), 8);
  assert.equal(sessionNow([], at(17, 21), 0), 0);
  assert.equal(diary[0].session, 50);
});

test('quick notes reuse only the current campaign session and chosen visibility, across dates', () => {
  const now = at(17, 21);
  const diary = [entry('current', 8, '2026-11-08'), entry('today-other', 9, '2026-11-17')];
  assert.equal(quickOps(diary, 'ещё', now, () => 'new', 'me', 8)?.entry, 'current');
  const fresh = quickOps([diary[1]], 'новая', now, () => 'new', 'me', 8)!;
  assert.equal(fresh.entry, 'new');
  assert.equal(fresh.session, 8);
  assert.deepEqual(fresh.ops[0], { op: 'add', list: 'diary', item: {
    id: 'new', session: 8, date: '2026-11-17', title: '', text: '', quick: [], vis: 'me',
  } });
  assert.equal(quickOps([entry('shared', 8, '2026-11-17', [], { vis: 'party' })], 'тайна', now, () => 'private', 'me', 8)?.entry, 'private');
});

test('the quick note appends a line to the entry of the session, or makes that entry first, in one edit', () => {
  const now = at(17, 21, 31);
  const today = entry('s4', 4, '2026-11-17');
  assert.deepEqual(quickOps([today], '  Под стойкой люк  ', now, () => 'new1'), {
    ops: [{ op: 'quick', id: 's4', text: 'Под стойкой люк' }], session: 4, entry: 's4',
  });
  assert.deepEqual(quickOps([entry('s3', 3, '2026-11-08')], 'Пришли в таверну', now, () => 'new1'), {
    ops: [
      { op: 'add', list: 'diary', item: { id: 'new1', session: 4, date: '2026-11-17', title: '', text: '', quick: [] } },
      { op: 'quick', id: 'new1', text: 'Пришли в таверну' },
    ],
    session: 4,
    entry: 'new1',
  });
  assert.equal(quickOps([today], '   ', now, () => 'x'), null, 'nothing to write');
  assert.equal(quickOps([today], 'я'.repeat(501), now, () => 'x')?.ops[0].op, 'quick');
  assert.equal((quickOps([today], 'я'.repeat(501), now, () => 'x')?.ops[0] as { text: string }).text.length, 500, 'cut to the longest line');
});

test('«Записать» finds the card a figurine made: by its character, and by its name for a figurine with a label of its own', () => {
  const people = [person('p1', 'mirra', 'Мирра'), person('p2', 'ghoul', 'Гуль 1'), person('p3', null, 'Назар')];
  const card = (char: string, name: string, labelled: boolean, others: string[] = []) => personFor(people, { char, name, labelled, of: name.replace(/ \d+$/, ''), others })?.id ?? null;
  assert.equal(card('mirra', 'Мирра', false), 'p1');
  assert.equal(card('mirra', 'Мирра Тест', false), 'p1', 'a renamed card is still the figurine’s');
  assert.equal(card('ghoul', 'Гуль 1', true), 'p2');
  assert.equal(card('ghoul', 'Гуль 2', true), null, 'another figurine of the same template is another card');
  assert.equal(card('ghoul', 'Гуль', false, ['Гуль 1']), null, 'the first of them has no number, and the card of the other is not its');
  assert.equal(card('nazar', 'Назар', false), null);
});

test('a figurine without a number never opens a card with a number of its kind, on the scene or not: it is asked about', () => {
  const people = [person('p2', 'gob', 'Гоблин 2')];
  const f = { char: 'gob', name: 'Гоблин', labelled: false, of: 'Гоблин', others: [] };
  assert.equal(personFor(people, f), null);
  assert.deepEqual(personsLeft(people, f).map((p) => p.id), ['p2']);
  assert.equal(personFor([...people, person('p1', 'gob', 'Гоблин')], f)?.id, 'p1');
  assert.deepEqual(personsLeft(people, { ...f, others: ['Гоблин 2'] }), [], 'its figurine stands here');
});

test('cards of one name are told apart by what is in them, those alike in that too by their place', () => {
  const people = [
    { ...person('a', 'gob', 'Гоблин'), session: 4, met: 'двор таверны' }, { ...person('b', 'gob', 'Гоблин'), notes: 'Хромает\nна левую' },
    person('c', 'ogre', 'Огр'), person('d', 'gob', 'Гоблин'), person('e', 'gob', 'Гоблин'), { ...person('f', 'gob', 'Гоблин'), notes: 'о'.repeat(200) },
  ];
  const hints = personHints(people.filter((p) => p.char === 'gob'), people);
  assert.deepEqual(hints.slice(0, 4), ['Сессия 4, двор таверны', 'Хромает на левую', '4-я в списке', '5-я в списке']);
  assert.equal(hints[4], `${'о'.repeat(60)}…`);
  assert.equal(new Set(hints).size, 5);
});

test('a figurine renamed since it was written down: the cards nobody carries the name of are asked about, a number is no new name', () => {
  const people = [person('p1', 'gob', 'Гоблин'), person('p2', 'gob', 'Гоблин 2'), person('p3', 'gob', 'Одноглазый'), person('p4', 'ogre', 'Огр')];
  const left = (name: string, others: string[]) => personsLeft(people, { char: 'gob', name, labelled: true, of: 'Гоблин', others }).map((p) => p.id);
  assert.deepEqual(left('Вожак', ['Гоблин', 'Одноглазый']), ['p2']);
  assert.deepEqual(left('Вожак', ['Гоблин', 'Гоблин 2', 'Одноглазый']), [], 'all of them stand here');
  assert.deepEqual(left('Гоблин 4', []), ['p3'], 'the name of its own was taken off again');
});

test('the card «Записать» makes: the figurine’s name, portrait, character and the session number', () => {
  assert.deepEqual(personOps({ char: 'mirra', name: 'Мирра', portrait: 'abc.png' }, 4, 'p9'), [
    { op: 'add', list: 'people', item: { id: 'p9', name: 'Мирра', portrait: 'abc.png', char: 'mirra', who: '', attitude: 'unknown', met: '', session: 4, notes: '', tags: [] } },
  ]);
  // a name longer than a card's is cut
  const long = personOps({ char: 'x', name: 'Я'.repeat(80), portrait: null }, 1, 'p1')[0] as { item: { name: string } };
  assert.equal(long.item.name.length, 60);
});

test('the line under a card’s name: the session, where met, who it is', () => {
  assert.equal(personLine({ ...person('a', null, 'М'), session: 4, met: 'двор таверны', who: 'Слишком много знает про люк' }), 'Сессия 4, двор таверны. Слишком много знает про люк');
  assert.equal(personLine({ ...person('a', null, 'М'), who: 'Бронежилет. Должен мне обед.' }), 'Бронежилет. Должен мне обед.');
  assert.equal(personLine(person('a', null, 'М')), '');
});

test('mentions: the entries whose text or quick lines name the card with «@»', () => {
  const diary = [
    entry('a', 3, '', [[1, 'видели @Мирра у колодца']]),
    entry('b', 4, '', [], { text: 'ничего' }),
    entry('c', 5, '', [], { text: 'снова @мирра' }),
  ];
  assert.deepEqual(mentionsOf(diary, 'Мирра').map((e) => e.id), ['a', 'c']);
  assert.deepEqual(mentionsOf(diary, ''), []);
});

test('a bonus of an item reads as the mockup writes it', () => {
  const labels = ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'];
  assert.equal(bonusText({ to: 'defense', ref: null, n: 1, stat: null }, labels, ENERGY_WORDS), 'Защита +1');
  assert.equal(bonusText({ to: 'hpMax', ref: null, n: -2, stat: null }, labels, ENERGY_WORDS), 'макс. хиты −2');
  assert.equal(bonusText({ to: 'save', ref: '1', n: 2, stat: null }, labels, ENERGY_WORDS), 'спасбросок ЛОВ +2');
  assert.equal(bonusText({ to: 'skill', ref: 'stealth', n: 1, stat: null }, labels, ENERGY_WORDS), 'Скрытность +1');
  assert.equal(bonusText({ to: 'speed', ref: null, n: 0, stat: 1 }, labels, ENERGY_WORDS), 'скорость + мод. ЛОВ');
  assert.equal(bonusText({ to: 'initiative', ref: null, n: 1, stat: 1 }, labels, ENERGY_WORDS), 'инициатива +1 + мод. ЛОВ');
});

test('«@Имя» in a text becomes a link to the card it names, the longest name first; other text stays as it is', () => {
  const names = ['Мирра', 'Мирра Тест', 'Акира'];
  assert.deepEqual(splitMentions('видели @мирра тест и @Акира.', names), [
    'видели ', { at: '@мирра тест', name: 'Мирра Тест' }, ' и ', { at: '@Акира', name: 'Акира' }, '.',
  ]);
  assert.deepEqual(splitMentions('почта a@b и @Никто', names), ['почта a@b и @Никто']);
  assert.deepEqual(splitMentions('', names), []);
});

test('a player’s line never lands in an entry somebody else reads: tonight’s shared entry gets a private twin with its number', () => {
  const now = at(17, 21, 31);
  const shared = entry('gm4', 4, '2026-11-17', [], { vis: 'gm', by: undefined });
  assert.deepEqual(quickOps([shared], 'моё', now, () => 'p1', 'me'), {
    ops: [
      { op: 'add', list: 'diary', item: { id: 'p1', session: 4, date: '2026-11-17', title: '', text: '', quick: [], vis: 'me' } },
      { op: 'quick', id: 'p1', text: 'моё' },
    ],
    session: 4,
    entry: 'p1',
  });
  const own = entry('me4', 4, '2026-11-17');
  assert.equal(quickOps([shared, own], 'ещё', now, () => 'x', 'me')?.entry, 'me4');
  // the GM's pick: his line goes only into an entry of the readers he picked
  const party = entry('pt4', 4, '2026-11-17', [], { vis: 'party', by: undefined });
  assert.equal(quickOps([party], 'тайна', now, () => 'g1', 'me')?.entry, 'g1', 'never into the party’s entry');
  assert.equal(quickOps([party, shared], 'владельцу', now, () => 'g2', 'gm')?.entry, 'gm4');
  // without a pick: wherever the session's entry is
  assert.equal(quickOps([shared], 'куда угодно', now, () => 'x')?.entry, 'gm4');
});

test('a full entry takes no more lines: the next goes into a new entry of the same session', () => {
  const now = at(17, 21, 31);
  const full = entry('f', 4, '2026-11-17', Array.from({ length: 200 }, (_, i) => [at(17, 20) + i, `строка ${i}`] as [number, string]));
  const r = quickOps([full], 'ещё одна', now, () => 'n1', 'me')!;
  assert.equal(r.entry, 'n1');
  assert.equal(r.session, 4);
});

test('who will read a record, as the toast says it: the player’s and the GM’s words', () => {
  assert.equal(readersText('me', false, 'Аня'), 'видите только вы');
  assert.equal(readersText('gm', false, 'Аня'), 'видите вы и ведущий');
  assert.equal(readersText('party', false, 'Аня'), 'видят все за столом');
  assert.equal(readersText('me', true, 'Аня'), 'видит только ведущий');
  assert.equal(readersText('gm', true, 'Аня'), 'видят ведущий и владелец (Аня)');
  assert.equal(readersText('gm', true, null), 'видит только ведущий');
  assert.equal(readersText('party', true, 'Аня'), 'видят все за столом');
});

test('a card «Записать» makes carries the visibility asked for; without one the server’s default holds', () => {
  const [op] = personOps({ char: 'm', name: 'М', portrait: null }, 1, 'p', 'me') as Array<{ item: Record<string, unknown> }>;
  assert.equal(op.item.vis, 'me');
  const [plain] = personOps({ char: 'm', name: 'М', portrait: null }, 1, 'p') as Array<{ item: Record<string, unknown> }>;
  assert.equal('vis' in plain.item, false);
});

test('old notes onto the page «Заметки»: appended after a blank line, or a new page for the owner and the GM', () => {
  const page = { id: 'notes', title: 'Заметки', text: 'меч', vis: 'gm' as const };
  const ids = () => { let n = 0; return () => `n${++n}`; };
  assert.deepEqual(notesToPage([page], '  лук  ', ids()), [{ op: 'patch', list: 'pages', id: 'notes', set: { text: 'меч\n\nлук' } }]);
  assert.deepEqual(notesToPage([{ ...page, text: '' }], 'лук', ids()), [{ op: 'patch', list: 'pages', id: 'notes', set: { text: 'лук' } }]);
  assert.deepEqual(notesToPage([], 'лук', ids()), [{ op: 'add', list: 'pages', item: { id: 'notes', title: 'Заметки', text: 'лук', vis: 'gm' } }]);
  assert.deepEqual(notesToPage([page], '   ', ids()), []);
});

test('old notes never get cut: what does not fit on «Заметки» goes whole onto «Заметки (2)», «Заметки (3)»…; no room for pages: null', () => {
  const ids = () => { let n = 0; return () => `n${++n}`; };
  const page = { id: 'notes', title: 'Заметки', text: 'я'.repeat(12_000), vis: 'gm' as const };
  const notes = 'ю'.repeat(10_000);
  const ops = notesToPage([page], notes, ids())!;
  assert.deepEqual(ops, [{ op: 'add', list: 'pages', item: { id: 'n1', title: 'Заметки (2)', text: notes, vis: 'gm' } }]);
  // a «(2)» already there: the next free number
  const two = { id: 'p2', title: 'Заметки (2)', text: '', vis: 'gm' as const };
  assert.equal((notesToPage([page, two], notes, ids())![0] as { item: { title: string } }).item.title, 'Заметки (3)');
  // more than a page holds (a file edited by hand): split into whole pages, nothing lost
  const huge = 'а'.repeat(16_000) + 'б'.repeat(5_000);
  const split = notesToPage([page], huge, ids())! as Array<{ item: { text: string; title: string } }>;
  assert.deepEqual(split.map((o) => o.item.title), ['Заметки (2)', 'Заметки (3)']);
  assert.equal(split.map((o) => o.item.text).join(''), huge);
  assert.ok(split.every((o) => o.item.text.length <= 16_000));
  // the list of pages is full: the move is refused, the old text stays
  const full = Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, title: `Стр ${i}`, text: '', vis: 'gm' as const }));
  assert.equal(notesToPage([{ ...page }, ...full.slice(1)], notes, ids()), null);
});
