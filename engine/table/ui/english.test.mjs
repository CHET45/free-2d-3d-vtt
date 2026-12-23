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
  assert.doesNotMatch(lobby.replace(/Юлий|Надя|Аня|Панфил|\s[ЮНП]\s/g, ''), RUSSIAN);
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
