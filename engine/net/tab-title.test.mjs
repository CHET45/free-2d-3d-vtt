import { FakeEvent, dom } from '../table/ui/fake-html.mjs';
import { sheet, snapshot, card, token, tableBench } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { mountTabTitle } = await import('./tab-title.ts');

const list = [{ token: 't1', init: 9 }, { token: 'g1' }];
const turn = (at, round = 1) => ({ round, queue: { at, list } });

function page(t) {
  const { title } = document;
  const own = Object.getOwnPropertyDescriptor(document, 'hidden');
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  t.after(() => {
    document.title = title;
    if (own) Object.defineProperty(document, 'hidden', own);
    else delete document.hidden;
  });
  dom.reset();
  const b = tableBench();
  mountTabTitle(b.store, 'Таверна')('Аня · Таверна');
  b.connect(snapshot({ chars: [sheet('rin', 'Рин'), card('goblin', 'гоблин', { kind: 'npc', hp: null })], tokens: [token('t1', 'rin'), token('g1', 'goblin')] }));
  return { ...b, show(on) { hidden = !on; document.dispatchEvent(new FakeEvent('visibilitychange')); } };
}

test('a tab that is not on view says in its title that the turn has come, until it is opened or the turn has passed', (t) => {
  const b = page(t);
  b.delta({ turn: turn('t1') });
  assert.equal(document.title, 'Аня · Таверна', 'the tab is open');
  b.show(false);
  assert.equal(document.title, 'Аня · Таверна', 'he has seen this turn');
  b.delta({ turn: turn('g1') });
  assert.equal(document.title, 'Аня · Таверна');
  b.delta({ turn: turn('t1', 2) });
  assert.equal(document.title, 'Ваш ход · Аня · Таверна');
  b.show(true);
  assert.equal(document.title, 'Аня · Таверна', 'opened');
  b.show(false);
  b.delta({ turn: turn('g1', 2) });
  b.delta({ turn: turn('t1', 2) });
  assert.equal(document.title, 'Ваш ход · Аня · Таверна', 'given back by «‹»: news again');
  b.delta({ turn: turn('g1', 2) });
  assert.equal(document.title, 'Аня · Таверна', 'the turn has passed');
});

test('while the table is on pause the turn is no news: nobody can act; it is once the pause is over', (t) => {
  const b = page(t);
  b.show(false);
  const pause = (paused) => b.socket.fire('settings', { ...b.store.settings(), paused });
  pause(true);
  b.delta({ turn: turn('t1') });
  assert.equal(document.title, 'Аня · Таверна');
  pause(false);
  assert.equal(document.title, 'Ваш ход · Аня · Таверна');
  pause(true);
  assert.equal(document.title, 'Аня · Таверна');
});

test('a roll the GM waits for stands there too, and a lost link says neither', (t) => {
  const b = page(t);
  const ask = { id: 'a1', what: { kind: 'check', stat: 0 }, vis: 'all' };
  b.socket.fire('asked', [ask]);
  assert.equal(document.title, 'Аня · Таверна');
  b.show(false);
  assert.equal(document.title, 'Ведущий просит бросок · Аня · Таверна');
  b.delta({ turn: turn('t1') });
  assert.equal(document.title, 'Ваш ход · Ведущий просит бросок · Аня · Таверна');
  b.socket.fire('asked', []);
  assert.equal(document.title, 'Ваш ход · Аня · Таверна');
  b.drop();
  assert.equal(document.title, 'Аня · Таверна');
});
