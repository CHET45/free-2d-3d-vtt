// Why a scene of walls is all darkness to a player: the words over the bottom panel (engine/fog/absent.ts).

import { byText, click, dom, text } from '../table/ui/fake-html.mjs';
import { card, sheet, snapshot, tableBench, token } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { mountAbsent } from './absent.ts';

beforeEach(() => dom.reset());

function open(state, { walled = true } = {}) {
  const b = tableBench();
  let changed = () => {};
  mountAbsent(b.table, { walled: () => walled, enter: () => false, onChange: (fn) => { changed = fn; return () => {}; } });
  b.connect(snapshot(state));
  return { ...b, said: () => { const el = document.querySelector('.map-absent'); return el.hidden ? '' : text(el); }, light: () => { walled = false; changed(); } };
}

test('one who watches without a character is told why the map is dark, and may choose one there', () => {
  const b = open({ chars: [card('yuli', 'Юлий', { owner: null })], tokens: [token('t1', 'yuli')] });
  click(byText(document.querySelector('.lobby'), 'button', 'Смотреть без персонажа'));
  dom.flush();
  assert.ok(document.querySelector('.lobby') === null);
  assert.match(b.said(), /вы смотрите без персонажа/);
  click(byText(document.querySelector('.map-absent'), 'button', 'Выбрать персонажа'));
  dom.flush();
  assert.ok(document.querySelector('.lobby'));
  b.light();
  assert.equal(b.said(), '');
});

test('a player whose figurine is not placed hears of the figurine; one whose figurine stands hears nothing', () => {
  assert.match(open({ chars: [sheet('yuli', 'Юлий')] }).said(), /ещё не поставил вашу фигурку/);
  dom.reset();
  assert.equal(open({ chars: [sheet('yuli', 'Юлий')], tokens: [token('t1', 'yuli')] }).said(), '');
});

test('a map without walls hides nothing from the watcher and says nothing', () => {
  const b = open({ chars: [] }, { walled: false });
  assert.equal(b.said(), '');
});

test('a screen without a name and a television choose no character: nothing is said to them', () => {
  for (const you of [{ role: 'spectator', name: '' }, { role: 'spectator', name: '', tv: true }]) {
    dom.reset();
    assert.equal(open({ chars: [card('yuli', 'Юлий', { owner: null })], you }).said(), '', JSON.stringify(you));
  }
});
