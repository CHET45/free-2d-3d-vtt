// The page in English: the language stands in the address before any module of the page is read.

import { byText, click, dom, text } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.location = { search: '?lang=en', href: 'http://table.test/?lang=en', gone: [], reload() { this.gone.push('reload'); }, replace(url) { this.gone.push(url); } };
const { card, sheet, snapshot, tableBench } = await import('./bench.mjs');
const { errorText, refusalText } = await import('./errors.ts');

const RUSSIAN = /[А-Яа-яЁё]/;

test('the entry and the refusals are in English, the names of the table stay', () => {
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), sheet('nadya', 'Надя'), card('panfil', 'Панфил', { owner: null })] }));
  const lobby = text(document.querySelector('.lobby'));
  assert.match(lobby, /Who are you playing\?/);
  assert.match(lobby, /Юлий/);
  assert.match(lobby, /You are in as “Аня”\./);
  // the link to the other language names it in that language
  assert.doesNotMatch(lobby.replace(/Русский$|Юлий|Надя|Аня|Панфил|\s[ЮНП]\s/g, ''), RUSSIAN);
  assert.equal(errorText({ code: 'rate' }), 'too fast, try again in a second');
  assert.equal(errorText({ code: 'limit', msg: 'объём загрузок на этот вечер исчерпан' }), 'the limit is reached: the upload allowance for this evening is used up');
  assert.equal(refusalText({ code: 'range', msg: 'Подойдите к двери ближе.' }), 'Come closer to the door.');
  assert.equal(document.documentElement.lang, 'en');
});

test('the menu shows the languages; another one is kept and the page starts anew in it', () => {
  dom.reset();
  const b = tableBench();
  b.connect(snapshot({}));
  click([...b.hud.querySelectorAll('.sh-buttons button')].find((x) => x.getAttribute('aria-label') === 'Menu'));
  const menu = b.hud.querySelector('.sh-pop');
  const [ru, en] = ['Русский', 'English'].map((name) => byText(menu, 'button', name));
  assert.equal(en.getAttribute('aria-pressed'), 'true');
  assert.doesNotMatch(text(menu).replace('Русский', ''), RUSSIAN);
  click(en);
  assert.deepEqual(location.gone, []);
  click(ru);
  assert.equal(localStorage.getItem('dnd3d:lang'), 'ru');
  assert.deepEqual(location.gone, ['http://table.test/?lang=ru']);
});

test('the addends of a number, which the server names in Russian, are in English; a name people gave stays', async () => {
  const { partLabel } = await import('../../../shared/sheet-calc.ts');
  const { calcTitle } = await import('./sheet-sections.ts');
  assert.equal(partLabel({ label: 'Бонус мастерства ×2', n: 4 }), 'Proficiency bonus ×2');
  assert.equal(partLabel({ label: 'Сила', n: 0, note: 'надет' }), 'Сила', 'an item of that name');
  assert.equal(calcTitle('Bonus', { value: 2, override: null, parts: [{ label: 'Уровень 3', n: 2 }] }), 'Bonus 2 = Level 3 2');
  assert.equal(calcTitle('Defense', { value: 13, override: null, parts: [{ label: 'База', n: 10, base: true }, { label: 'Ловкость', n: 1 }, { label: 'Щит Юлия', n: 2, note: 'в руках' }] }),
    'Defense 13 = Base 10 Dexterity +1 Щит Юлия +2');
});

test('a refusal of the server with numbers in it and a length are in English', async () => {
  const { formatFeet, formatFeetChip } = await import('../../../shared/units.ts');
  assert.equal(errorText({ code: 'bad-input', msg: 'бросок не дальше 18 м: здесь 20' }), `${errorText({ code: 'bad-input' })}: a throw goes no farther than 18 m: here 20`);
  assert.equal(errorText({ code: 'bad-input', msg: 'ровно 3 элемента, а здесь 4' }), `${errorText({ code: 'bad-input' })}: exactly 3 items, here 4`);
  // what a check of files says has its English on the GM's page alone: a player reads the refusal without it
  assert.equal(errorText({ code: 'bad-input', msg: 'ожидалась строка с разметкой SVG' }), errorText({ code: 'bad-input' }));
  assert.equal(formatFeet(30), '30 ft (9.1 m)');
  assert.equal(formatFeetChip(7.5), '7.5 ft · 2.3 m');
});
