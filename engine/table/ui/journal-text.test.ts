// One kind of lines, and the lines as a text to keep.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateWords, journalFile, journalText, picked } from './journal-text.ts';
import type { LineView } from './journal-lines.ts';

const at = (d: number, h: number, m: number): number => new Date(2027, 0, d, h, m).getTime();
const msg = (id: string, who: string, body: object): LineView => ({ id, kind: 'msg', mine: false, who, color: '#fff', body } as unknown as LineView);

test('a picture of an earlier evening stands among the pictures alone; rounds only with all the lines', () => {
  assert.deepEqual([picked({ kind: 'picture', shelf: true }, 'all'), picked({ kind: 'picture', shelf: true }, 'picture'), picked({ kind: 'picture' }, 'all')], [false, true, true]);
  assert.deepEqual([picked({ kind: 'round' }, 'all'), picked({ kind: 'round' }, 'say'), picked({ kind: 'roll' }, 'roll')], [true, false, true]);
});

test('the text: a heading for each day, one row for a line, however it was written', () => {
  const text = journalText('Двор', [
    { at: at(3, 23, 59), view: msg('1', 'Илья', { type: 'roll', label: 'Восприятие', total: 18, how: 'd20 13 + 5'}) },
    { at: at(4, 0, 5), view: { id: '2', kind: 'sys', text: 'Раунд 2' } as LineView },
    { at: at(4, 0, 6), view: msg('3', 'Ведущий', { type: 'text', text: 'Дверь\nскрипит', note: null }) },
    { at: at(4, 0, 7), view: msg('4', 'Ведущий', { type: 'picture', asset: 'x.png', title: 'Письмо', note: null }) },
  ]);
  assert.deepEqual(text.split('\n'), [
    'Двор', '', '3 января 2027 г.', '23:59  Илья: Восприятие: 18 (d20 13 + 5)', '', '4 января 2027 г.',
    '00:05  — Раунд 2 —', '00:06  Ведущий: Дверь скрипит', '00:07  Ведущий: [Картинка: Письмо]', '',
  ]);
  assert.equal(journalFile(at(4, 0, 7)), 'journal-2027-01-04.txt');
});

test('a thousand lines ask for one formatter of their time', (t) => {
  let made = 0;
  const real = Intl.DateTimeFormat;
  t.mock.method(Intl, 'DateTimeFormat', function (...a: ConstructorParameters<typeof real>) { made++; return new real(...a); });
  const day = dateWords({ day: 'numeric', month: 'long' });
  for (let i = 0; i < 1000; i++) day(at(1 + i % 28, 12, 0));
  assert.equal(made, 1);
  assert.equal(day(at(3, 12, 0)), '3 января');
});
