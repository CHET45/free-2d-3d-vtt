// The GM's request for a roll on a player's page (roll-ask.ts): the card, the roll it makes, and when it goes.

import { dom, byText, click, text } from './fake-html.mjs';
import { LOOK, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { defaultCharacter } from '../../../shared/model.ts';
import { sheetCalc } from '../../../shared/sheet-calc.ts';

beforeEach(() => dom.reset());

function view(id, name, wisdom) {
  const c = defaultCharacter(id, 'pc', name, 'Аня', LOOK);
  c.stats = [10, 10, 10, 10, wisdom, 10];
  const { gmNotes: _gm, ...rest } = c;
  return sheet(id, name, { ...rest, view: 'sheet', rev: 1, calc: sheetCalc(c, () => true) });
}
const ASK = { id: 'q1', what: { kind: 'row', row: 'skill.perception' }, note: 'под полом шуршит', vis: 'all' };

function player(chars = [view('yuli', 'Юлий', 16)], asked = undefined) {
  const b = tableBench();
  const snap = () => ({ ...snapshot({ chars, tokens: chars.map((c) => token(`t-${c.id}`, c.id)) }), ...(asked ? { asked } : {}) });
  b.connect(snap());
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 4001 }));
  return {
    ...b,
    ask(...list) {
      b.socket.fire('asked', list);
      dom.flush();
    },
    card: () => b.hud.querySelector('.sh-above .roll-ask'),
    rolls: () => b.socket.requests('roll'),
  };
}

test('a request stands over the bottom panel with what is asked and the GM\'s words; the button rolls it with the character\'s numbers', async () => {
  const b = player();
  assert.equal(b.card(), null);
  b.ask(ASK);
  assert.match(text(b.card()), /Ведущий просит: Восприятие/);
  assert.match(text(b.card()), /под полом шуршит/);
  assert.equal(b.card().querySelector('select'), null, 'one character: nothing to choose');
  click(byText(b.card(), 'button', 'Бросить d20 +3'));
  await settle();
  assert.deepEqual(b.rolls(), [{ formula: '1d20+3', label: 'Восприятие', vis: 'all', from: { kind: 'skill', ref: 'perception' }, char: 'yuli', token: 't-yuli', ask: 'q1' }]);
  b.ask();
  assert.equal(b.card(), null, 'answered: the server says it is gone');
});

test('it is there after a reload, and gone when the next snapshot has none', () => {
  const b = player(undefined, [ASK]);
  dom.flush();
  assert.ok(b.card());
  b.socket.fire('snapshot', snapshot({ chars: [view('yuli', 'Юлий', 16)] }));
  dom.flush();
  assert.equal(b.card(), null);
});

test('with two characters the one played is taken, another can be picked', async () => {
  const b = player([view('yuli', 'Юлий', 16), view('mira', 'Мира', 8)]);
  b.table.store.select('t-mira');
  b.ask(ASK);
  assert.ok(byText(b.card(), 'button', 'Бросить d20 −1'));
  const pick = b.card().querySelector('select');
  assert.deepEqual(pick.querySelectorAll('option').map(text), ['Мира', 'Юлий']);
  pick.value = 'yuli';
  pick.dispatchEvent(new Event('change'));
  dom.flush();
  click(byText(b.card(), 'button', 'Бросить d20 +3'));
  await settle();
  assert.equal(b.rolls()[0].char, 'yuli');
});

test('another name on the page: the character picked before is not picked for the next player', async () => {
  const b = player([view('yuli', 'Юлий', 16), view('mira', 'Мира', 8)]);
  b.table.store.select('t-mira');
  b.ask(ASK);
  const pick = b.card().querySelector('select');
  pick.value = 'yuli';
  pick.dispatchEvent(new Event('change'));
  dom.flush();
  localStorage.setItem('dnd3d-char:боря', 'mira');
  b.socket.answer('rename', () => {
    b.delta({ chars: [{ ...view('mira', 'Мира', 8), owner: 'Боря' }, { ...view('yuli', 'Юлий', 16), owner: 'Боря' }] });
    return { ok: true, name: 'Боря', carried: 0 };
  });
  await b.store.rename('Боря', true);
  await settle();
  assert.ok(byText(b.card(), 'button', 'Бросить d20 −1'));
});

test('asked for one of his characters, he rolls for that one: there is nothing to pick', async () => {
  const b = player([view('yuli', 'Юлий', 16), view('mira', 'Мира', 8)]);
  b.table.store.select('t-mira');
  b.ask({ ...ASK, what: { kind: 'row', row: 'save.4' }, note: '', char: 'yuli', token: 't-yuli' });
  assert.equal(b.card().querySelector('select'), null);
  assert.match(text(b.card()), /Юлий/);
  click(byText(b.card(), 'button', 'Бросить d20 +3'));
  await settle();
  assert.deepEqual(b.rolls().map((r) => [r.char, r.token, r.from]), [['yuli', 't-yuli', { kind: 'save', ref: '4' }]]);
});

test('a player without a character rolls the bare d20; a formula is rolled as asked', async () => {
  const b = player([]);
  b.ask(ASK);
  click(byText(b.card(), 'button', 'Бросить d20'));
  await settle();
  assert.deepEqual(b.rolls()[0], { formula: '1d20', label: 'Восприятие', vis: 'all', from: { kind: 'free', ref: '' }, ask: 'q1' });
  b.ask({ id: 'q2', what: { kind: 'formula', formula: '2d6+1' }, note: '', vis: 'gm' });
  assert.match(text(b.card()), /только ведущему/);
  click(byText(b.card(), 'button', 'Бросить 2d6+1'));
  await settle();
  assert.equal(b.rolls()[1].formula, '2d6+1');
});

test('several wait behind one card; folded it is a chip, and a new request opens it again', () => {
  const b = player();
  b.ask(ASK, { ...ASK, id: 'q2' });
  assert.match(text(b.card()), /и ещё 1/);
  click(b.card().querySelector('.roll-ask-fold'));
  dom.flush();
  assert.equal(b.card(), null);
  assert.equal(text(b.hud.querySelector('.roll-ask-chip')), 'Ведущий просит бросок · 2');
  b.ask({ ...ASK, id: 'q2' });
  assert.equal(b.card(), null, 'one of them went: nothing new');
  b.ask({ ...ASK, id: 'q2' }, { ...ASK, id: 'q3' });
  assert.ok(b.card());
});

test('a request closed meanwhile is told in words; one press sends one roll', async () => {
  const b = player();
  b.socket.answer('roll', () => ({ ok: false, code: 'not-found' }));
  b.ask(ASK);
  const button = byText(b.card(), 'button', 'Бросить d20 +3');
  click(button);
  click(button);
  await settle();
  assert.equal(b.rolls().length, 1);
  assert.match(b.toasts.at(-1), /Этой просьбы о броске уже нет/);
});

test('the GM\'s own page has no card', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' } }));
  assert.equal(b.hud.querySelector('.roll-ask-host'), null);
});
