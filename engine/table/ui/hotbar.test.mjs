// The hotbar lane in stage A: only the enter states. Slots arrive with the abilities, and what a
// caster with assigned abilities shows changes then, so no character here has any.

import { dom, byText, click, text } from './fake-html.mjs';
import { gm, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

beforeEach(() => dom.reset());

const lane = (b) => b.hud.querySelector('.hotbar-wrap');
const hasHotbar = () => document.body.querySelector('.hotbar') !== null;

function playing(extra = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий')], ...extra }));
  return b;
}

test('nothing is in the lane before the first snapshot, nor without a character to play', () => {
  const b = tableBench();
  assert.equal(text(lane(b)), '');
  b.connect(snapshot());
  assert.equal(text(lane(b)), '');
  assert.equal(hasHotbar(), false);
});

test('a character played but not on the scene gets one button that puts it there', async () => {
  const b = playing();
  const button = lane(b).querySelector('button');
  assert.equal(text(button), 'Выйти на сцену');
  assert.equal(button.title, 'Поставить фигурку «Юлий» у входа на сцену');
  assert.equal(hasHotbar(), true);

  click(button);
  dom.flush();
  assert.equal(b.socket.requests('token:add').length, 1);
  assert.equal(lane(b).querySelector('button').disabled, true);

  const [waiting] = b.socket.waiting;
  b.socket.fire('delta', { tokens: [token('t1', 'yuli')] });
  waiting.done(null, { ok: true, ids: ['t1'] });
  await settle();
  assert.equal(lane(b).querySelector('button.sl.e') !== null, true, 'on the scene: the cells of its panel, empty ones to put things on');
  assert.equal(byText(lane(b), 'button', 'Выйти на сцену'), null);
});

test('the button stays in any round: players act freely', () => {
  const b = playing();
  assert.ok(byText(lane(b), 'button', 'Выйти на сцену'));
  b.delta({ turn: { round: 3 } });
  dom.flush();
  assert.ok(byText(lane(b), 'button', 'Выйти на сцену'));
});

test('without the server the button stays and is switched off', () => {
  const b = playing();
  b.drop();
  const button = lane(b).querySelector('button');
  assert.equal(button.disabled, true);
  assert.equal(button.title, 'Нет связи с сервером');
});

test('the GM never gets the enter button, not even for a player\'s character off the scene', () => {
  const b = tableBench({ role: 'gm', name: '' });
  const offScene = gm('yuli', 'Юлий', { kind: 'pc', owner: 'Аня' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [offScene, gm('goblin', 'Гоблин')], tokens: [token('g1', 'goblin')] }));
  assert.equal(byText(lane(b), 'button', 'Выйти на сцену'), null);
  b.store.select('g1');
  dom.flush();
  assert.equal(byText(lane(b), 'button', 'Выйти на сцену'), null);
});
