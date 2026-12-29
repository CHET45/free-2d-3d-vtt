// The page of the GM's helper: buttons of the turns and «Музыка» in the round bar, only while the GM lets him, and nothing of
// it for anybody else.

import { byText, click, dom, FakeEvent, text } from './fake-html.mjs';
import { card, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { attachRound } = await import('../round.ts');

beforeEach(() => dom.reset());

const OFF = { asset: null, t0: 0, loop: true, volume: 0.5 };
const [INN, WOOD, GMS] = ['a1', 'b2', 'c3'].map((x) => `${x.repeat(10)}.mp3`);
const music = [{ asset: INN, name: 'Таверна.mp3' }, { asset: WOOD, name: 'Лес.ogg' }];

function bench(o = {}) {
  const b = tableBench();
  attachRound(b.table);
  for (const e of ['turn:set', 'sound:play', 'sound:set', 'sound:stop']) b.socket.answer(e, () => o.answer ?? { ok: true });
  const snap = snapshot({ chars: [sheet('yuli', 'Юлий'), card('mirra', 'Мирра')], tokens: [token('t1', 'yuli'), token('m1', 'mirra')] });
  if (o.turn) snap.table.turn = o.turn;
  b.connect({ ...snap, sound: { music: OFF, ambient: OFF }, ...(o.help ? { help: o.help } : {}) });
  dom.flush();
  const bar = () => b.hud.querySelector('.turn-bar');
  const pop = () => {
    const box = b.hud.querySelector('.sh-pop');
    return box === null || box.hidden ? null : box;
  };
  return { ...b, bar, pop, button: (label) => byText(bar(), 'button', label) };
}
const queue = (at, list = [{ token: 't1', init: 5 }, { token: 'm1' }]) => ({ round: 2, queue: { at, list } });

test('a player who helps with nothing has the round alone', () => {
  const b = bench({ turn: queue('t1') });
  assert.equal(b.bar().querySelectorAll('button').length, 0);
});

test('the turns: by the order the page shows, else by rounds; a press names the turn it was for', async () => {
  const b = bench({ turn: queue('t1'), help: { turns: true } });
  assert.equal(b.button('Музыка'), null);
  click(b.button('Следующий ход'));
  await settle();
  click(b.bar().querySelector('.turn-back'));
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').map((r) => r.op), [{ kind: 'pass', round: 2, at: 't1' }, { kind: 'back', round: 2, at: 't1' }]);
  // one goes whom he does not see: the press says that his page showed it, and nobody is marked
  b.socket.fire('delta', { turn: { round: 2, queue: { ...queue('t1').queue, unseen: true } } });
  dom.flush();
  click(b.button('Следующий ход'));
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op, { kind: 'pass', round: 2, at: 't1', unseen: true });
  b.socket.fire('delta', { turn: queue(null, []) });
  dom.flush();
  click(b.button('Следующий ход'));
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op, { kind: 'pass', round: 2, at: null });
  b.socket.fire('delta', { turn: { round: 2 } });
  dom.flush();
  click(b.button('Следующий раунд'));
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op, { kind: 'next', round: 2 });
  b.socket.fire('delta', { turn: { round: 1 } });
  dom.flush();
  assert.equal(b.bar().querySelector('.turn-back').disabled, true);
  b.socket.fire('settings', { ...b.table.store.settings(), paused: true });
  b.table.refresh();
  b.socket.fire('delta', { turn: { round: 3 } });
  dom.flush();
  assert.equal(b.button('Следующий раунд').disabled, true, 'held by the pause');
});

test('«Музыка»: his tracks by name, the next of them, the volume let go, the stop; music of the GM has no name', async () => {
  const b = bench({ help: { music } });
  assert.equal(b.bar().querySelector('.turn-back'), null);
  click(b.button('Музыка'));
  assert.match(text(b.pop()), /Сейчас тихо/);
  assert.equal(byText(b.pop(), 'button', 'Стоп').disabled, true);
  click(byText(b.pop(), '.help-tracks button', 'Лес'));
  assert.deepEqual(b.socket.requests('sound:play'), [{ channel: 'music', asset: WOOD }]);
  b.socket.fire('sound', { music: { ...OFF, asset: WOOD, t0: 1 }, ambient: OFF });
  dom.flush();
  assert.match(text(b.pop()), /Играет: Лес/);
  click(byText(b.pop(), 'button', 'Следующая'));
  assert.deepEqual(b.socket.requests('sound:play').at(-1), { channel: 'music', asset: INN });
  b.socket.fire('sound', { music: { ...OFF, asset: GMS, t0: 2 }, ambient: OFF });
  dom.flush();
  assert.match(text(b.pop()), /Сейчас играет музыка ведущего/);
  const slider = b.pop().querySelector('input[type="range"]');
  slider.value = '0.2';
  slider.dispatchEvent(new FakeEvent('change'));
  assert.deepEqual(b.socket.requests('sound:set'), [{ channel: 'music', volume: 0.2 }]);
  click(byText(b.pop(), 'button', 'Стоп'));
  assert.deepEqual(b.socket.requests('sound:stop'), [{ channel: 'music' }]);
  b.socket.fire('help', { music: [] });
  dom.flush();
  assert.match(text(b.pop()), /Ведущий ещё не отметил для вас ни одной дорожки/);
});

test('the right given and taken at an open page: he is told, the buttons come and go with the open list', () => {
  const b = bench({ turn: queue('t1') });
  b.socket.fire('help', { turns: true, music });
  dom.flush();
  assert.equal(b.toasts.at(-1), 'Вы помогаете ведущему: музыка, ход и раунд');
  click(b.button('Музыка'));
  assert.ok(b.pop());
  const said = b.toasts.length;
  b.socket.fire('help', { turns: true, music: [music[0]] });
  assert.equal(b.toasts.length, said, 'another mark is no news of the right');
  b.socket.fire('help', null);
  dom.flush();
  assert.equal(b.toasts.at(-1), 'Помогать ведущему больше не нужно');
  assert.equal(b.pop(), null);
  assert.equal(b.bar().querySelectorAll('button').length, 0);
});

test('a refusal is said', async () => {
  const b = bench({ help: { music }, answer: { ok: false, code: 'not-found' } });
  click(b.button('Музыка'));
  click(byText(b.pop(), 'button', 'Следующая'));
  await settle();
  assert.match(b.toasts.at(-1), /^Не получилось: /);
});
