// «Попросить бросок» of «Партия» (roll-asks.ts): the form, the request it sends, and the list of the answers.

import { dom, byText, click, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { mountPartyTab } from './party-tab.ts';

beforeEach(() => dom.reset());

function bench(asks, chars = [gm('yuna', 'Юна', { kind: 'pc', owner: 'Вера' })]) {
  const b = tableBench({ role: 'gm', name: '' });
  const body = document.createElement('div');
  document.body.appendChild(body);
  const shown = [];
  mountPartyTab({ id: 'party', body, setBadge() {}, onShow: (fn) => shown.push(fn), onHide() {} }, b.table);
  const snap = snapshot({ you: { role: 'gm', name: '' }, chars });
  snap.roster = [{ name: 'Мио', screens: 1 }, { name: 'Катя', screens: 2 }];
  if (asks) snap.asks = asks;
  b.connect(snap);
  for (const fn of shown) fn();
  dom.flush();
  b.socket.answer('roll:ask', () => ({ ok: true, id: 'q1' }));
  b.socket.answer('roll:unask', () => ({ ok: true }));
  const press = (label) => {
    click(byText(body, 'button', label));
    dom.flush();
  };
  const send = () => {
    click(body.querySelector('.pt-ask-form .sh-btn.pri'));
    dom.flush();
  };
  return { ...b, body, press, send, sent: () => b.socket.requests('roll:ask') };
}
const roll = (total, face) => ({
  id: 'r1', t0: 1, until: 2, by: 'Мио', role: 'player', formula: '1d20+3', label: 'Восприятие', vis: 'all', from: null,
  char: { id: 'rin', name: 'Рин' }, parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [face], kept: [true], keep: null, value: face }, { kind: 'const', sign: 1, value: 3 }], total,
});

test('nobody chosen: everyone on the line is asked, with the words and the visibility of the form', async () => {
  const b = bench();
  b.press('Попросить бросок');
  type(b.body.querySelector('[aria-label="Слова к просьбе"]'), ' под полом шуршит ');
  b.press('Скрытый');
  b.send();
  await settle();
  assert.deepEqual(b.sent(), [{ to: ['Катя', 'Мио'], what: { kind: 'row', row: 'skill.perception' }, note: 'под полом шуршит', vis: 'gm' }]);
  assert.equal(b.body.querySelector('.pt-ask-form'), null, 'the form folds');
});

test('everyone on the line: who watches without a character is not waited for, but may be picked by name', async () => {
  const b = bench(null, [gm('yuna', 'Юна', { kind: 'pc', owner: 'Вера' }), gm('rin', 'Рин', { kind: 'pc', owner: 'Мио' })]);
  b.press('Попросить бросок');
  b.send();
  await settle();
  assert.deepEqual(b.sent().at(-1).to, ['Мио']);
  b.press('Попросить бросок');
  b.press('Катя');
  b.send();
  await settle();
  assert.deepEqual(b.sent().at(-1).to, ['Катя']);
});

test('chosen by name, one who is away too; the choice of a save', async () => {
  const b = bench();
  b.press('Попросить бросок');
  b.press('Вера');
  b.press('Мио');
  const what = b.body.querySelector('select');
  assert.equal(what.querySelectorAll('option').length, 18 + 6 + 7 + 1);
  what.value = 'save.1';
  what.dispatchEvent(new Event('change'));
  dom.flush();
  b.send();
  await settle();
  assert.deepEqual(b.sent(), [{ to: ['Вера', 'Мио'], what: { kind: 'row', row: 'save.1' }, note: '', vis: 'all' }]);
});

test('a formula is checked before it is sent', async () => {
  const b = bench();
  b.press('Попросить бросок');
  const what = b.body.querySelector('select');
  what.value = 'formula';
  what.dispatchEvent(new Event('change'));
  dom.flush();
  const field = b.body.querySelector('[aria-label="Формула броска"]');
  type(field, '2d7');
  b.send();
  await settle();
  assert.deepEqual(b.sent(), []);
  assert.match(text(b.body.querySelector('[role="alert"]')), /d7/);
  type(field, '2d6+1');
  b.send();
  await settle();
  assert.deepEqual(b.sent()[0].what, { kind: 'formula', formula: '2d6+1' });
});

test('one list says who rolled what, who rolls, who has not and who is away; «Закрыть» closes the request', async () => {
  const ask = { id: 'q1', what: { kind: 'row', row: 'skill.perception' }, note: '', vis: 'gm', answers: [{ name: 'Мио', roll: roll(17, 14) }, { name: 'Катя' }, { name: 'Вера' }] };
  const b = bench([ask]);
  const box = () => b.body.querySelector('[data-ask="q1"]');
  assert.match(text(box().querySelector('.pt-ask-head')), /Восприятие.*1 из 3 · скрытый/);
  const rows = () => box().querySelectorAll('.pt-ask-row').map((x) => text(x).replace(/\s+/g, ' '));
  assert.match(rows()[0], /Мио · Рин.*14 \+ 3.*17$/);
  assert.match(rows()[1], /Катя.*ещё не бросил$/);
  assert.match(rows()[2], /Вера.*не в сети$/);
  b.socket.fire('asks', [{ ...ask, answers: [ask.answers[0], { name: 'Катя', roll: null }, ask.answers[2]] }]);
  dom.flush();
  assert.match(rows()[1], /бросает…$/);
  click(byText(box(), 'button', 'Закрыть'));
  await settle();
  assert.deepEqual(b.socket.requests('roll:unask'), [{ id: 'q1' }]);
  b.socket.fire('asks', []);
  dom.flush();
  assert.equal(box(), null);
});
