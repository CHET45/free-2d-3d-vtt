// The small page parts of the players' screen on the HUD tests' stand-in document: toasts, the notices row, the
// texts for a switch the GM flips, and the name dialog.

import { dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { DEFAULT_SWITCHES } from '../../shared/model.ts';
import { askName, createNotices, createToasts, showKeyNeeded, switchToasts } from './ui.ts';
import { forgetTyped } from '../shell/lang-link.ts';

beforeEach(() => dom.reset());

const hud = () => {
  const h = document.createElement('div');
  h.className = 'hud';
  document.body.appendChild(h);
  return h;
};
const switches = (over = {}) => ({ ...DEFAULT_SWITCHES, ...over });

test('a toast is plain text in its own panel at once, fades by itself, and at most three stay', () => {
  const h = hud();
  const toast = createToasts(h);
  const box = h.querySelector('.net-toasts');
  assert.equal(box.getAttribute('aria-live'), 'polite');
  toast('Замечено: <b>люк</b>');
  // the GM layer marks an error notice on the toast that has just appeared, so it must be there now and be text
  const first = box.querySelector('.net-toast');
  assert.ok(first.classList.contains('panel'));
  assert.equal(first.textContent, 'Замечено: <b>люк</b>');
  assert.equal(first.querySelector('b'), null);
  first.dispatchEvent(new Event('animationend'));
  assert.equal(box.children.length, 0);
  for (const n of [1, 2, 3, 4]) toast(`Тост ${n}`);
  assert.deepEqual(box.children.map(text), ['Тост 2', 'Тост 3', 'Тост 4']);
});

test('a toast of several sentences stays as long as they are read', () => {
  const h = hud();
  const toast = createToasts(h);
  toast('Дверь заперта');
  toast('Стол не сохраняется. '.repeat(9));
  toast('Стол не сохраняется. '.repeat(90));
  assert.deepEqual(h.querySelector('.net-toasts').children.map((x) => x.style.animationDuration ?? ''), ['', '13s', '20s']);
});

test('a toast about the same thing takes the place of the last one; without a text the last one only goes', () => {
  const h = hud();
  const toast = createToasts(h);
  const said = () => h.querySelector('.net-toasts').children.map(text);
  toast('Дверь заперта');
  toast('Ваш ход', 'turn');
  toast('Раунд 2 · Вы следующий', 'turn');
  assert.deepEqual(said(), ['Дверь заперта', 'Раунд 2 · Вы следующий']);
  toast('', 'turn');
  assert.deepEqual(said(), ['Дверь заперта']);
});

test('the notices row is absent until a switch is on: the camera lock, and «Ведущий остановил игроков» while stopped without a permission', () => {
  const h = hud();
  const notices = createNotices(h);
  const row = h.querySelector('.net-notices');
  assert.equal(row.hidden, true);
  assert.equal(document.body.classList.contains('has-notice'), false);
  const chips = () => row.querySelectorAll('.net-chip').filter((c) => !c.hidden).map(text);

  notices.show(switches({ camLock: true }), 'Аня');
  assert.equal(row.hidden, false);
  assert.deepEqual(chips(), ['Камера закреплена — смотрим вместе']);
  assert.equal(document.body.classList.contains('has-notice'), true);

  notices.show(switches({ camLock: true, paused: true }), 'Аня');
  assert.deepEqual(chips(), ['Стол на паузе — ждём ведущего', 'Камера закреплена — смотрим вместе']);

  notices.show(switches({ lockSheets: true, marks: true }), 'Аня');
  assert.equal(row.hidden, true);
  assert.equal(document.body.classList.contains('has-notice'), false);
});

test('a lost link is told on a phone over an open panel too, which gives it the room', () => {
  const notices = createNotices(hud());
  notices.link('Нет связи — переподключаюсь…');
  assert.equal(document.body.classList.contains('link-lost'), true);
  notices.link(null);
  assert.equal(document.body.classList.contains('link-lost'), false);
  const css = readFileSync(new URL('./session.css', import.meta.url), 'utf8');
  const open = String.raw`body\.link-lost \.hud:has\(> \.sh-dock:not\(\[hidden\]\)\) > `;
  assert.match(css, new RegExp(`${open}\\.sh-dock \\{ top: `));
  assert.match(css, new RegExp(`${open}\\.sh-top \\{ z-index: 21; \\}`), 'above the panel (20)');
});

test('a switch the GM flips is told once per change; the camera lock and the marks are not', () => {
  assert.deepEqual(switchToasts(switches(), switches(), 'Аня'), []);
  assert.deepEqual(switchToasts(switches(), switches({ lockSheets: true }), 'Аня'), [['Ведущий закрыл листы от правки', 'sheets']]);
  assert.deepEqual(switchToasts(switches({ lockSheets: true }), switches(), 'Аня'), [['Листы снова можно править', 'sheets']]);
  assert.deepEqual(switchToasts(switches(), switches({ camLock: true, marks: true }), 'Аня'), []);
  assert.deepEqual(switchToasts(switches(), switches({ paused: true }), 'Аня'), [['Ведущий поставил стол на паузу', 'pause']]);
  assert.deepEqual(switchToasts(switches({ paused: true }), switches({ paused: false }), 'Аня'), [['Пауза кончилась, играем дальше', 'pause']]);
  assert.deepEqual(switchToasts(switches(), switches({ paused: false }), 'Аня'), [], 'a switch never touched is off');
});

test('the name dialog is modal, says what the name is for, and resolves with the trimmed name', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answer = askName('Аня');
  const layer = document.querySelector('.net-join');
  assert.ok(layer.hasAttribute('data-modal'));
  assert.match(text(layer), /Ваш ник игрока/);
  assert.match(text(layer), /По нику стол узнаёт вас и ваших персонажей\./);
  assert.match(text(layer), /Это ваш ник, а не имя персонажа\./);
  const input = layer.querySelector('input');
  assert.equal(input.placeholder, 'Ваш ник игрока');
  assert.equal(input.maxLength, 24);
  assert.equal(input.value, 'Аня');
  t.mock.timers.tick(50);
  assert.equal(document.activeElement, input);

  const form = layer.querySelector('form');
  input.value = '   ';
  form.dispatchEvent(new Event('submit'));
  assert.ok(document.querySelector('.net-join'), 'an empty name keeps the dialog');
  assert.equal(layer.querySelector('.net-wrong').hidden, false, 'and says why');
  input.dispatchEvent(new Event('input'));
  assert.equal(layer.querySelector('.net-wrong').hidden, true, 'gone once a name is being typed');

  input.value = '  Аня 2 ';
  const submit = new Event('submit');
  form.dispatchEvent(submit);
  assert.equal(submit.defaultPrevented, true);
  assert.equal(await answer, 'Аня 2');
  assert.equal(document.querySelector('.net-join'), null);
});

test('the card «Нужна личная ссылка» takes a pasted link: an app on the home screen has no address bar', () => {
  const opened = [];
  showKeyNeeded((key) => opened.push(key));
  showKeyNeeded();
  assert.equal(document.querySelectorAll('.net-key').length, 1);
  const form = document.querySelector('.net-key form');
  const [input, wrong] = [form.querySelector('input'), form.querySelector('.net-wrong')];
  const send = (value) => {
    input.value = value;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
  };
  assert.equal(wrong.hidden, true);
  send('https://table.test/');
  assert.equal(wrong.hidden, false);
  assert.match(text(wrong), /нет личного ключа/);
  input.dispatchEvent(new Event('input'));
  assert.equal(wrong.hidden, true);
  assert.deepEqual(opened, []);
  send(`https://table.test/#key=${'k'.repeat(22)}`);
  assert.deepEqual(opened, ['k'.repeat(22)]);
  assert.equal(wrong.hidden, true);
});

test('what is wrong with the link stands first among the notices, and a press on it is heard', () => {
  const h = hud();
  let pressed = 0;
  const notices = createNotices(h, () => pressed++);
  const row = h.querySelector('.net-notices');
  notices.link('Нет связи — переподключаюсь…');
  notices.show(switches({ paused: true }), 'Аня');
  assert.deepEqual(row.querySelectorAll('.net-chip').filter((c) => !c.hidden).map(text), ['Нет связи — переподключаюсь…', 'Стол на паузе — ждём ведущего']);
  row.querySelector('.net-lost').click();
  assert.equal(pressed, 1);
  notices.show(switches(), 'Аня');
  assert.equal(row.hidden, false, 'the link is still down');
  notices.link(null);
  assert.equal(row.hidden, true);
});

test('the windows before the table offer the page in the other language: the menu «⋯» with the choice lies behind them', () => {
  const was = globalThis.location;
  let reloads = 0;
  globalThis.location = { href: 'http://table.test/?debug', search: '?debug', reload() { reloads++; }, replace() {} };
  try {
    void askName();
    showKeyNeeded();
    const links = document.querySelectorAll('.net-join .lang-link');
    assert.deepEqual(links.map((b) => [text(b), b.getAttribute('lang'), b.type]), [['English', 'en', 'button'], ['English', 'en', 'button']]);
    const nick = document.querySelector('.net-join input');
    nick.value = 'Пет';
    const link = document.querySelector('.net-key input');
    link.value = 'http://table.test/#key=abc';
    links[0].dispatchEvent(new Event('click'));
    links[1].dispatchEvent(new Event('click'));
    assert.equal(localStorage.getItem('dnd3d:lang'), 'en');
    assert.equal(reloads, 2);
    for (const w of document.querySelectorAll('.net-join')) w.remove();
    void askName('Гость');
    assert.equal(document.querySelector('.net-join input').value, 'Пет', 'what was typed goes over');
    showKeyNeeded();
    assert.equal(document.querySelector('.net-key input').value, 'http://table.test/#key=abc', 'each field its own');
    for (const field of ['nick', 'link']) assert.equal(sessionStorage.getItem(`dnd3d:typed:${field}`), null);
    links[1].dispatchEvent(new Event('click'));
    assert.notEqual(sessionStorage.getItem('dnd3d:typed:link'), null);
    forgetTyped();
    assert.equal(sessionStorage.getItem('dnd3d:typed:link'), null, 'at the table no key is left in the tab');
  } finally {
    localStorage.removeItem('dnd3d:lang');
    globalThis.location = was;
  }
});
