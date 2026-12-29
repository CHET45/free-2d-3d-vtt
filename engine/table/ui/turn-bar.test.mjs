// The round bar with the order of turns under it: nothing while the GM keeps none, portraits with the one whose turn it is,
// the player's own roll of initiative; on the GM's page the switch, the buttons and the list.

import { byText, click, dom, FakeEvent, text, type } from './fake-html.mjs';
import { card, gm, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { attachRound } = await import('../round.ts');
const { AGAIN_MS } = await import('./turn-end.ts');
const { createTurnCamera } = await import('./turn-camera.ts');
const { faceLetters, turnCall } = await import('../state/turn.ts');
const { PHONE } = await import('../../shell/phone.ts');
const { turnActions } = await import('../../gm/table/turn-tab.ts');
const { mountTurnQueue } = await import('../../gm/table/turn-queue.ts');
const { settle } = await import('./bench.mjs');

beforeEach(() => dom.reset());

const tokens = [token('m1', 'mirra', { p: [2, 0, 3] }), token('t1', 'yuli'), token('x1', 'mahito')];
const faces = (b) => b.hud.querySelectorAll('.turn-p');
const names = (b) => faces(b).map((f) => f.getAttribute('title'));

test('a player with several characters reads whose initiative the button rolls', () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), sheet('lis', 'Лис')], tokens: [token('t1', 'yuli'), token('t2', 'lis')] }));
  const queue = (...list) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list } } });
    dom.flush();
    return text(b.hud.querySelector('.turn-roll'));
  };
  assert.equal(queue({ token: 't1' }, { token: 't2' }), 'Бросить инициативу: Юлий');
  assert.equal(queue({ token: 't1', init: 9 }, { token: 't2' }), 'Бросить инициативу: Лис');
  assert.equal(queue({ token: 't2' }), 'Бросить инициативу');
});

test('without an order there is the round alone; with it a player sees who goes, hears of his turn and rolls his initiative', async () => {
  const b = tableBench();
  attachRound(b.table);
  const chars = [card('mirra', 'Мирра'), sheet('yuli', 'Юлий', { calc: { initiative: { value: 2, parts: [], override: null } } }), card('mahito', 'Махито', { kind: 'npc', hp: null })];
  b.connect(snapshot({ chars, tokens }));
  b.socket.fire('delta', { turn: { round: 2 } });
  dom.flush();
  assert.equal(b.hud.querySelector('.turn-strip'), null);
  assert.match(text(b.hud.querySelector('.turn-bar')), /Раунд 2/);

  const queue = (at, init) => ({ round: 2, queue: { at, list: [{ token: 'x1' }, { token: 't1', ...(init === undefined ? {} : { init }) }, { token: 'gone' }, { token: 'm1' }] } });
  b.socket.fire('delta', { turn: queue(null) });
  dom.flush();
  assert.deepEqual(names(b), ['Махито', 'Юлий', 'Мирра'], 'one the page does not hold is left out');
  click(byText(b.hud, '.turn-roll', 'Бросить инициативу'));
  assert.deepEqual(b.socket.requests('roll')[0].from, { kind: 'init', ref: '' });
  assert.equal(b.socket.requests('roll')[0].char, 'yuli');

  b.socket.fire('delta', { turn: queue('x1', 14) });
  dom.flush();
  assert.equal(b.hud.querySelector('.turn-roll'), null, 'rolled');
  assert.equal(text(faces(b)[1].querySelector('.turn-n')), '14');
  assert.ok(faces(b)[0].classList.contains('at'));
  assert.equal(b.toasts.filter((x) => /Ваш ход/.test(x)).length, 0);
  b.socket.fire('delta', { turn: queue('t1', 14) });
  dom.flush();
  assert.equal(b.toasts.at(-1), 'Ваш ход: Юлий');
  assert.equal(faces(b)[1].getAttribute('aria-current'), 'step');
  click(faces(b)[2]);
  assert.equal(b.table.store.selection(), 'm1');
});

test('the toast of a new round names what has run out, as far as this page sees it', async () => {
  const b = tableBench({ role: 'gm' });
  attachRound(b.table);
  const burns = (left) => ({ id: 'Горит', n: null, rounds: { left, of: 2 } });
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  const goblin = (id, n, conditions) => token(id, 'gob', { label: `Гоблин ${n}`, vitals, conditions });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('gob', 'Гоблин', { unique: false })], tokens: [goblin('g1', 1, [burns(2)]), goblin('g2', 2, [burns(1)])] }));
  b.socket.fire('delta', { turn: { round: 2 }, tokens: [goblin('g1', 1, [burns(1)]), goblin('g2', 2)] });
  assert.equal(b.toasts.at(-1), 'Раунд 2 · Кончилось: Горит — Гоблин 2');
  // taken off by hand: the next round has nothing to say about it
  b.socket.fire('delta', { tokens: [goblin('g1', 1)] });
  b.socket.fire('delta', { turn: { round: 3 } });
  assert.equal(b.toasts.at(-1), 'Раунд 3');
  // his own edit is still unanswered when the round counts it: the next round names it all the same
  b.store.patchToken('g1', { conditions: [{ id: 'Горит', set: { rounds: 2 } }] });
  b.store.sendNow(false);
  b.socket.fire('delta', { turn: { round: 4 }, tokens: [goblin('g1', 1, [burns(1)])] });
  b.socket.waiting.find((r) => r.event === 'token:patch').done(null, { ok: true });
  await settle();
  b.socket.fire('delta', { turn: { round: 5 }, tokens: [goblin('g1', 1)] });
  assert.equal(b.toasts.at(-1), 'Раунд 5 · Кончилось: Горит — Гоблин 1');
  // the answer waits for the server's disk: the news of the edit and of the next round come first
  b.store.patchToken('g1', { conditions: [{ id: 'Горит', set: { rounds: 1 } }] });
  b.store.sendNow(false);
  b.socket.fire('delta', { tokens: [goblin('g1', 1, [{ ...burns(1), rounds: { left: 1, of: 1 } }])] });
  b.socket.fire('delta', { turn: { round: 6 }, tokens: [goblin('g1', 1)] });
  assert.equal(b.toasts.at(-1), 'Раунд 6 · Кончилось: Горит — Гоблин 1');
  b.socket.fire('delta', { tokens: [goblin('g1', 1, [burns(1)])] });
  b.socket.fire('delta', { turn: { round: 2 } });
  assert.equal(b.toasts.at(-1), 'Назад: раунд 2', 'a step back ends nothing');
});

test('with the end of the fight the round goes too, the page loaded anew as well; the GM keeps his buttons', () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий')], tokens: [token('t1', 'yuli')] }));
  b.socket.fire('delta', { turn: { round: 3 } });
  dom.flush();
  assert.match(text(b.hud.querySelector('.turn-bar')), /Раунд 3/);
  b.socket.fire('delta', { turn: { round: 1, over: true } });
  dom.flush();
  assert.ok(b.hud.querySelector('.turn-bar') === null);
  b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: [{ token: 't1' }] } } });
  dom.flush();
  assert.match(text(b.hud.querySelector('.turn-bar')), /Раунд 1/, 'the next fight');
  dom.reset();
  const g = tableBench({ role: 'gm' });
  attachRound(g.table, { extra: () => 'Следующий раунд' });
  const s = snapshot({ you: { role: 'gm', name: '' } });
  s.table.turn = { round: 1, over: true };
  g.connect(s);
  dom.flush();
  assert.equal(text(g.hud.querySelector('.turn-bar')), 'Следующий раунд');
});

test('who has rolled initiative reads that the game master is waited for, until somebody he sees goes', () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [card('mirra', 'Мирра'), sheet('yuli', 'Юлий')], tokens }));
  const word = (at, init, list = [{ token: 't1', ...init }, { token: 'm1' }], round = 1) => {
    b.socket.fire('delta', { turn: { round, queue: { at, list } } });
    dom.flush();
    const el = b.hud.querySelector('.turn-word');
    return el === null ? null : text(el);
  };
  assert.equal(word(null, {}), null, 'the button asks for his roll');
  assert.equal(word(null, { init: 12 }), 'Записано, ждём ведущего');
  assert.equal(word(null, { init: 12 }, undefined, 2), null, 'a later round: the fight goes on');
  assert.equal(word('m1', { init: 12 }), 'Вы следующий');
  assert.equal(word(null, { init: 12 }), 'Записано, ждём ведущего', 'the game master took the order back');
  assert.equal(word(null, {}, [{ token: 'm1' }]), null, 'nobody goes yet: he may still be put in');
  assert.equal(word('m1', {}, [{ token: 'm1' }]), 'Вас нет в порядке ходов. Скажите ведущему');
});

test('a new round that is his turn too is one line, not two', () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), card('mirra', 'Мирра')], tokens: [token('t1', 'yuli'), token('m1', 'mirra')], turn: { round: 1, queue: { at: 'm1', list: [{ token: 't1' }, { token: 'm1' }] } } }));
  dom.flush();
  b.socket.fire('delta', { turn: { round: 2, queue: { at: 't1', list: [{ token: 't1' }, { token: 'm1' }] } } });
  dom.flush();
  assert.deepEqual(b.toasts.filter((x) => /Раунд|ход/.test(x)), ['Раунд 2 · Ваш ход: Юлий']);
});

test('the camera stays when whose turn it is can be seen, and goes no nearer when it cannot', () => {
  const b = tableBench();
  attachRound(b.table);
  const far = token('x1', 'mahito', { p: [40, 0, 0] });
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), card('mahito', 'Махито')], tokens: [token('t1', 'yuli', { p: [1, 0, 1] }), far] }));
  const queue = (at) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at, list: [{ token: 't1' }, { token: 'x1' }] } } });
    dom.flush();
  };
  queue('t1');
  assert.deepEqual(b.app.flights, []);
  queue('x1');
  assert.equal(b.app.flights.length, 1);
  const [x, y] = b.app.flights[0].target;
  assert.ok(x > 20 && x < 40, `just into the picture: ${x}`);
  assert.equal(y, 0);
  b.app.locked = true;
  queue('t1');
  queue('x1');
  assert.equal(b.app.flights.length, 1, 'the GM holds it');
});

test('the view is told where the player\'s own figurine stands on another\'s turn, and that a turn is his own; the GM\'s and a guest\'s of neither', () => {
  const run = (role, chars) => {
    const went = [];
    const b = tableBench({ role, stage: { bring: (...a) => went.push(a) } });
    if (role === 'gm') b.app.ctx.ui.shell.setFollow(true);
    attachRound(b.table);
    b.connect(snapshot({ you: { role, name: role === 'gm' ? 'Ведущий' : 'Аня' }, chars, tokens: [token('t1', 'rin', { p: [1, 0, 1] }), token('x1', 'goblin', { p: [40, 0, 0] })] }));
    for (const at of ['x1', 't1', 'unseen']) b.socket.fire('delta', { turn: { round: 1, queue: { at, list: [{ token: 't1' }, { token: 'x1' }] } } });
    return went;
  };
  const goblin = card('goblin', 'Гоблин');
  assert.deepEqual(run('player', [sheet('rin', 'Рин'), goblin]), [[[40, 0, 0], false, { back: false, beside: [1, 0, 1] }], [[1, 0, 1], false, { back: true }]]);
  assert.deepEqual(run('player', [card('rin', 'Рин'), goblin]), [[[40, 0, 0], false, { back: false }], [[1, 0, 1], false, { back: false }]]);
  assert.deepEqual(run('gm', [sheet('rin', 'Рин'), goblin]), [[[40, 0, 0], true], [[1, 0, 1], true]]);
});

test('the end of the fight, or of the order alone, gives the zoom back; a turn that is told to be nobody\'s does not', () => {
  const rests = [];
  let keys = null;
  const b = tableBench({ stage: { bring() {}, rest: (own) => rests.push(own) } });
  b.app.ctx.onKeysMove = (fn) => { keys = fn; return () => { keys = null; }; };
  const round = attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('rin', 'Рин')], tokens: [token('t1', 'rin', { p: [1, 0, 1] })] }));
  const turn = (t) => b.socket.fire('delta', { turn: t });
  const order = (at) => turn({ round: 1, queue: { at, list: [{ token: 't1' }] } });
  order('t1');
  order(null);
  assert.deepEqual(rests, [], 'it may be one he does not see');
  turn({ round: 1, over: true });
  assert.deepEqual(rests, [[1, 0, 1]]);
  turn({ round: 1 });
  assert.equal(rests.length, 1);
  order('t1');
  turn({ round: 1 });
  assert.equal(rests.length, 2, 'the order put away');
  order('t1');
  keys();
  turn({ round: 1 });
  assert.equal(rests.length, 2, 'he has just moved the map by the keys');
  round.dispose();
  assert.equal(keys, null);
});

test('the map a player has just moved by hand is left to him for a while; a tap and a figurine in the hand are no such move', async () => {
  // long beside what a busy computer may oversleep in `later(10)`
  const HOLD = 400;
  const root = document.createElement('div');
  const map = document.createElement('canvas');
  root.append(map);
  document.body.append(root);
  let holds = false;
  let rests = 0;
  const went = [];
  const camera = createTurnCamera(root, { on: () => () => {}, holding: () => holds }, () => true, (id) => went.push(id), HOLD, () => rests++);
  const ev = (type, x = 0) => map.dispatchEvent(new FakeEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: 'touch', buttons: 1, clientX: x, clientY: 0 }));
  const later = (ms) => new Promise((r) => setTimeout(r, ms));
  ev('pointerdown'); ev('pointermove', 5); ev('pointerup', 5);
  camera.turn('a');
  assert.deepEqual(went, ['a'], 'a tap');
  ev('pointerdown'); holds = true; ev('pointermove', 90); holds = false; ev('pointerup', 90);
  camera.turn('b');
  assert.deepEqual(went, ['a', 'b'], 'a figurine');
  ev('pointerdown'); ev('pointermove', 90);
  camera.turn('c');
  await later(HOLD + 40);
  assert.equal(went.length, 2, 'a finger that rests holds it still');
  ev('pointerup', 90);
  await later(10);
  assert.deepEqual(went, ['a', 'b'], 'he looks');
  camera.turn('d');
  await later(HOLD + 40);
  assert.deepEqual(went, ['a', 'b', 'd'], 'then to whose turn it is by now');
  ev('wheel');
  camera.turn('e');
  assert.equal(went.length, 3, 'the wheel is a hand too');
  await later(HOLD + 40);
  camera.looks();
  camera.turn('f');
  assert.deepEqual(went.slice(3), ['e'], 'the keys as well');
  camera.over();
  assert.equal(rests, 0);
  await later(HOLD + 40);
  assert.deepEqual([went.slice(3), rests], [['e'], 1], 'the end takes the place of a turn that waited');
  camera.turn(null);
  await later(5);
  assert.equal(rests, 1, 'nobody\'s turn is no end');
  ev('pointerdown');
  camera.over();
  camera.turn('g');
  camera.dispose();
  await later(HOLD + 40);
  assert.deepEqual([went.length, rests], [4, 1]);
  root.remove();
});

test('the camera waits for the hand: it goes when the figurine or the map is let go, and only if the turn is still his', async () => {
  const b = tableBench();
  attachRound(b.table);
  const at = (id, x) => token(id, 'mahito', { p: [x, 0, 0] });
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), card('mahito', 'Махито')], tokens: [token('t1', 'yuli', { p: [1, 0, 1] }), at('x1', 40), at('x2', -40)] }));
  const queue = (now) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at: now, list: [{ token: 't1' }, { token: 'x1' }, { token: 'x2' }] } } });
    dom.flush();
  };
  const press = (type, pointerId, isPrimary = true) => document.body.dispatchEvent(new FakeEvent(type, { bubbles: true, pointerId, isPrimary, pointerType: 'touch' }));
  const later = () => new Promise((r) => setTimeout(r, 5));
  queue('t1');
  press('pointerdown', 1);
  press('pointerdown', 2, false);
  queue('x1');
  assert.equal(b.app.flights.length, 0, 'two fingers move the map');
  press('pointerup', 1);
  await later();
  assert.equal(b.app.flights.length, 0, 'one is still down');
  press('pointerup', 2);
  await later();
  assert.equal(b.app.flights.length, 1);
  assert.ok(b.app.flights[0].target[0] > 0);
  // led by the keys: no pointer tells that it was put down, the table does
  b.table.store.hold('t1');
  queue('x2');
  assert.equal(b.app.flights.length, 1);
  b.table.store.release('t1');
  b.table.store.hold('t1');
  b.table.store.moveToken('t1', [1.5, 0, 1], 0);
  await later();
  assert.equal(b.app.flights.length, 1);
  b.table.store.drop('t1', [1.5, 0, 1], 0);
  await later();
  assert.equal(b.app.flights.length, 2);
  // the turn went on meanwhile to one who is in the picture
  press('pointerdown', 1);
  queue('x1');
  queue('t1');
  press('pointerup', 1);
  await later();
  assert.equal(b.app.flights.length, 2);
});

test('the waiting camera asks anew whether it follows, and a hand let go outside the window holds nothing', async () => {
  const heard = new Map();
  const add = globalThis.addEventListener;
  globalThis.addEventListener = (type, fn) => heard.set(type, fn);
  const b = tableBench();
  attachRound(b.table);
  globalThis.addEventListener = add;
  const at = (id, x) => token(id, 'mahito', { p: [x, 0, 0] });
  b.connect(snapshot({ chars: [card('mahito', 'Махито')], tokens: [at('x1', 40), at('x2', -40)] }));
  const queue = (now) => b.socket.fire('delta', { turn: { round: 1, queue: { at: now, list: [{ token: 'x1' }, { token: 'x2' }] } } });
  const mouse = (type, buttons) => document.body.dispatchEvent(new FakeEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: 'mouse', buttons }));
  const later = () => new Promise((r) => setTimeout(r, 5));
  const { shell } = b.app.ctx.ui;
  const finger = (type) => document.body.dispatchEvent(new FakeEvent(type, { bubbles: true, pointerId: 2, isPrimary: true, pointerType: 'touch', buttons: 0 }));
  mouse('pointerdown', 1);
  queue('x1');
  shell.setFollow(false);
  mouse('pointerup', 0);
  await later();
  assert.equal(b.app.flights.length, 0, 'switched off meanwhile');
  shell.setFollow(true);
  mouse('pointerdown', 1);
  queue('x2');
  mouse('pointermove', 1);
  await later();
  assert.equal(b.app.flights.length, 0, 'still held');
  mouse('pointermove', 0);
  await later();
  assert.equal(b.app.flights.length, 1, 'let go outside');
  mouse('pointerdown', 1);
  queue('x1');
  heard.get('blur')();
  await later();
  assert.equal(b.app.flights.length, 2, 'the window left');
  finger('pointerdown');
  queue('x2');
  finger('pointermove');
  await later();
  assert.equal(b.app.flights.length, 2, 'a finger is down until it goes up, whatever its moves say of buttons');
  finger('pointerup');
  await later();
  assert.equal(b.app.flights.length, 3);
});

test('one met and out of sight stands there grey under the name the player knows; its turn neither calls him nor leads his camera', () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий')], tokens: [token('t1', 'yuli')] }));
  const known = { name: 'Страж', look: { kind: 'chip', color: '#884422', scale: 1 }, portrait: null };
  const queue = (at) => ({ round: 1, queue: { at, list: [{ token: 'g1', known }, { token: 't1', init: 3 }] } });
  const before = b.table.store.selection();
  b.socket.fire('delta', { turn: queue('t1') });
  dom.flush();
  const face = () => faces(b)[0];
  assert.deepEqual(names(b), ['Страж: вне поля зрения', 'Юлий']);
  assert.ok(face().classList.contains('lost') && !face().classList.contains('at'));
  assert.equal(face().querySelector('.turn-n'), null);
  const toasts = b.toasts.filter((x) => /Ваш ход/.test(x)).length;
  b.socket.fire('delta', { turn: queue('g1') });
  dom.flush();
  assert.equal(b.toasts.filter((x) => /Ваш ход/.test(x)).length, toasts, 'not his turn');
  assert.ok(face().classList.contains('at'));
  assert.equal(face().getAttribute('aria-label'), 'Страж: сейчас ходит, вне поля зрения');
  click(face());
  assert.equal(b.toasts.at(-1), 'Страж: сейчас ходит, вне поля зрения');
  assert.equal(b.table.store.selection(), before, 'there is nothing to select');
});

test('of several alike each has its number on its face, the remembered one too; a name of the GM\'s adds nothing', () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({
    chars: [sheet('yuli', 'Юлий'), card('gob', 'Гоблин', { kind: 'npc', owner: null, hp: null })],
    tokens: [token('t1', 'yuli'), token('g0', 'gob'), token('g2', 'gob', { label: 'Гоблин 2' }), token('g3', 'gob', { label: 'Одноглазый' })],
  }));
  const known = { name: 'Гоблин 4', look: { kind: 'chip', color: '#884422', scale: 1 }, portrait: null, n: 4 };
  b.socket.fire('delta', { turn: { round: 1, queue: { at: 't1', list: [{ token: 't1', init: 3 }, { token: 'g0' }, { token: 'g2' }, { token: 'g3' }, { token: 'g4', known }] } } });
  dom.flush();
  assert.deepEqual(faces(b).map((f) => text(f.querySelector('.turn-no') ?? { textContent: '' })), ['', '', '2', '', '4']);
});

test('the GM switches it on in «Инструменты», passes turns, writes initiative in «Список»', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  mountTurnQueue(b.table);
  const chars = [gm('mirra', 'Мирра'), gm('yuli', 'Юлий'), gm('mahito', 'Махито', { kind: 'npc' })];
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars, tokens }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  dom.flush();
  assert.ok(b.hud.querySelector('.turn-next-round'), 'off: the button of the rounds');
  const ops = () => b.socket.requests('turn:set').map((q) => q.op);
  click(b.hud.querySelector('.sh-tools'));
  click(byText(document, '.sh-row', 'Порядок ходов'));
  await settle();
  assert.deepEqual(ops(), [{ kind: 'queue', on: true }]);

  b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: [{ token: 't1', init: 14.5 }, { token: 'm1' }] } } });
  dom.flush();
  assert.equal(text(b.hud.querySelector('.turn-pass')).trim(), 'Начать');
  assert.equal(b.hud.querySelector('.turn-next-round'), null);
  click(b.hud.querySelector('.turn-pass'));
  await settle();
  assert.deepEqual(ops().at(-1), { kind: 'pass', round: 1, at: null });

  click(b.hud.querySelector('.turn-edit'));
  dom.flush();
  const box = () => document.querySelector('.gm-queue');
  const fields = box().querySelectorAll('input');
  assert.deepEqual(fields.map((f) => f.value), ['14,5', '']);
  type(fields[1], '14,75');
  fields[1].blur();
  await settle();
  assert.deepEqual(ops().at(-1), { kind: 'init', token: 'm1', init: 14.75 });
  click(byText(box(), 'button', 'Бросить за остальных'));
  await settle();
  assert.deepEqual(ops().at(-1), { kind: 'roll' });
  click(byText(box(), 'button', 'Добавить всех нескрытых (1)'));
  await settle();
  assert.deepEqual(ops().at(-1), { kind: 'join', tokens: ['x1'] });
});

test('«Бросить за остальных» stands beside «Начать» while somebody has no number, and nothing waits for it', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  mountTurnQueue(b.table);
  const chars = [gm('hero', 'Рин', { kind: 'pc', owner: 'Аня' }), gm('goblin', 'Гоблин', { kind: 'npc', unique: false })];
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars, tokens: [token('h1', 'hero'), token('g1', 'goblin'), token('g2', 'goblin')] }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  const roll = () => b.hud.querySelector('.turn-rest');
  const queue = async (list, at = null) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at, list } } });
    await settle();
    dom.flush();
  };
  await queue([{ token: 'h1' }]);
  assert.ok(b.hud.querySelector('.turn-join'));
  assert.equal(roll(), null, 'the button for everybody comes first');
  await queue([{ token: 'g1', init: 4 }, { token: 'h1' }]);
  assert.equal(text(roll()), 'Бросить за остальных (1)', 'the GM fills the list by hand');
  await queue([{ token: 'g1', init: 4 }, { token: 'g2', init: 3 }, { token: 'h1' }]);
  assert.equal(text(roll()), 'Бросить за остальных (1)');
  assert.match(roll().getAttribute('title'), /Рин/);
  assert.equal(b.hud.querySelector('.turn-pass').disabled, false, '«Начать» works as it is');
  click(roll());
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op, { kind: 'roll' });
  await queue([{ token: 'h1', init: 12 }, { token: 'g1', init: 4 }, { token: 'g2', init: 3 }]);
  assert.equal(roll(), null);
  await queue([{ token: 'g1', init: 4 }, { token: 'h1' }], 'g1');
  assert.equal(roll(), null, 'the fight goes on: it is in «Список»');
});

test('before the first turn one press brings in everyone in sight and rolls for the opponents; the hidden are counted, never added', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  mountTurnQueue(b.table);
  const vitals = { hp: 0, hpMax: 10, hpTemp: 0, counters: [], conditions: [] };
  const chars = [gm('hero', 'Рин', { kind: 'pc', owner: 'Аня' }), gm('goblin', 'Гоблин', { kind: 'npc', unique: false })];
  b.connect(snapshot({
    you: { role: 'gm', name: '' }, chars,
    tokens: [token('h1', 'hero'), token('g1', 'goblin'), token('g2', 'goblin'), token('g3', 'goblin', { hidden: true }), token('dead', 'goblin', { vitals })],
  }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  dom.flush();
  const offer = () => b.hud.querySelector('.turn-join');
  const queue = async (q) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: [{ token: 'h1' }], ...q } } });
    await settle();
    dom.flush();
  };
  assert.equal(offer(), null, 'no order, nothing to offer');
  await queue({});
  assert.equal(text(offer()), 'Добавить нескрытых и бросить инициативу');
  assert.match(offer().getAttribute('title'), /их 2: /);
  assert.match(offer().getAttribute('title'), /Скрытых фигурок не в списке: 1/);
  click(offer());
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op, { kind: 'join', tokens: ['g1', 'g2'], roll: true });
  click(b.hud.querySelector('.turn-edit'));
  dom.flush();
  assert.match(text(document.querySelector('.gm-queue-hidden')), /Скрытых фигурок не в списке: 1/);
  assert.ok(byText(document.querySelector('.gm-queue'), 'button', 'Добавить всех нескрытых (2)'), 'the fallen one is not among all');
  // a player's character that lies there has a turn for its death saves
  b.socket.fire('delta', { tokens: [token('h1', 'hero', { vitals, rev: 2 })] });
  await queue({ list: [{ token: 'g1', init: 4 }, { token: 'g2', init: 3 }] });
  assert.ok(byText(document.querySelector('.gm-queue'), 'button', 'Добавить всех нескрытых (1)'));
  click(offer());
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op.tokens, ['h1']);
  b.socket.fire('delta', { tokens: [token('h1', 'hero', { rev: 3 })] });
  await queue({ list: [{ token: 'h1' }, { token: 'g1', init: 4 }, { token: 'g2', init: 3 }] });
  assert.equal(offer(), null, 'the hidden one and the fallen one do not bring the button back');
  await queue({ at: 'h1' });
  assert.equal(offer(), null, 'the fight goes on: who comes later is added by «Список»');
  const late = () => b.hud.querySelector('.turn-bar .turn-late');
  assert.equal(late(), null);
  // a player came in the middle of the fight, and an opponent with him: the button is for the player's
  await queue({ at: 'g1', list: [{ token: 'g1', init: 4 }] });
  assert.equal(text(late()), 'Добавить: Рин');
  click(late());
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op, { kind: 'join', tokens: ['h1'], roll: true });
  b.socket.fire('delta', { tokens: [token('h2', 'hero')] });
  await settle();
  dom.flush();
  assert.equal(text(late()), 'Добавить пришедших (2)');
  await queue({ list: [{ token: 'g1', init: 4 }] });
  assert.equal(late(), null, 'before the first turn there is the other button');
});

test('the one press leaves out the peaceful, who have nothing to fight with, and says whom; the list still adds them', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  mountTurnQueue(b.table);
  const attack = { id: 'a1', name: 'Дубина', stat: 0, prof: true, hit: 0, damage: '1d6', range: '', note: '', bonuses: [] };
  const own = (extra) => ({ kind: 'npc', unique: true, ...extra });
  const items = (attackOf) => ({ inventory: { items: [{ id: 'i1', name: 'Нож', ...(attackOf ? { attack: attackOf } : {}) }] } });
  const chars = [
    gm('hero', 'Рин', { kind: 'pc', owner: 'Аня' }), gm('ogre', 'Огр', own({ attacks: [attack] })), gm('goblin', 'Гоблин', own({ abilities: ['bolt'] })),
    gm('shade', 'Тень', own({ attacks: [], records: items({ stat: 0, damage: '1d4' }) })), gm('mio', 'Мио', own({ attacks: [], records: items(null) })), gm('wolf', 'Гром', own({ owner: 'Аня' })),
  ];
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars, tokens: chars.map((c) => token(`t-${c.id}`, c.id)) }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  const queue = async (list) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list } } });
    await settle();
    dom.flush();
  };
  await queue([]);
  const offer = () => b.hud.querySelector('.turn-join');
  assert.match(offer().getAttribute('title'), /их 5: .*не встанут: Мио\./);
  click(offer());
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op.tokens, ['t-hero', 't-ogre', 't-goblin', 't-shade', 't-wolf']);
  click(b.hud.querySelector('.turn-edit'));
  dom.flush();
  assert.match(text(document.querySelector('.gm-queue-peace')), /Без атак и способностей, поэтому не встанут: Мио\./);
  assert.ok(byText(document.querySelector('.gm-queue'), 'button', 'Добавить всех нескрытых (6)'));
  await queue(['t-hero', 't-ogre', 't-goblin', 't-shade', 't-wolf'].map((id) => ({ token: id, init: 5 })));
  assert.equal(offer(), null, 'the peaceful one does not hold the button there');
  // a GM who writes no attacks at all still gets everybody
  b.socket.fire('delta', { gone: { tokens: ['t-ogre', 't-goblin', 't-shade'] } });
  await queue([]);
  click(offer());
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op.tokens, ['t-hero', 't-mio', 't-wolf']);
});

test('a player who is not in the order of a fight that goes on reads so, till he is', async () => {
  const b = tableBench();
  const own = sheet('hero', 'Рин', { owner: 'Аня' });
  const order = async (list) => {
    b.socket.fire('delta', { turn: { round: 2, queue: { at: list[0]?.token ?? null, list } } });
    await settle();
    dom.flush();
  };
  attachRound(b.table);
  b.connect(snapshot({ chars: [own, card('mirra', 'Мио')], tokens: [token('m1', 'mirra')] }));
  const word = () => b.hud.querySelector('.turn-word.out');
  await order([{ token: 'm1' }]);
  assert.equal(word(), null, 'his figurine is not on the scene');
  b.socket.fire('delta', { tokens: [token('h1', 'hero')] });
  await order([{ token: 'm1' }]);
  assert.equal(text(word()), 'Вас нет в порядке ходов. Скажите ведущему');
  await order([]);
  assert.equal(word(), null, 'before the first turn, and after the order is gone');
  await order([{ token: 'm1' }, { token: 'h1' }]);
  assert.equal(word(), null);
});

test('after the last of the order has left on its turn the button is still «Следующий ход», and «‹» works in the first round', () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('yuli', 'Юлий')], tokens: [token('t1', 'yuli')], turn: null }));
  const queue = (extra) => b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: [{ token: 't1', init: 1 }], ...extra } } });
  queue({ spent: true });
  dom.flush();
  assert.equal(text(b.hud.querySelector('.turn-pass')).trim(), 'Следующий ход');
  assert.equal(b.hud.querySelector('.turn-back').disabled, false);
  queue({});
  dom.flush();
  assert.equal(text(b.hud.querySelector('.turn-pass')).trim(), 'Начать');
  assert.equal(b.hud.querySelector('.turn-back').disabled, true);
});

test('the GM’s list says how many hit points each has left, and follows them', () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  mountTurnQueue(b.table);
  const vitals = (hp, hpTemp = 0) => ({ hp, hpMax: 7, hpTemp, counters: [] });
  const goblin = (id, hp, extra = {}) => token(id, 'goblin', { vitals: vitals(hp), ...extra });
  b.connect(snapshot({
    you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false }), gm('rin', 'Рин', { kind: 'pc', owner: 'Аня', vitals: { ...gm('rin', 'Рин').vitals, hp: 20, hpMax: 22, hpTemp: 3 } })],
    tokens: [goblin('g1', 7), goblin('g2', 2, { hidden: true }), token('t1', 'rin')],
  }));
  b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: [{ token: 'g1' }, { token: 'g2' }, { token: 't1' }] } } });
  dom.flush();
  click(b.hud.querySelector('.turn-edit'));
  dom.flush();
  const said = () => document.querySelectorAll('.gm-queue-name small').map((x) => text(x).replace(/\s+/g, ' ').trim());
  assert.deepEqual(said(), ['7/7', '2/7 · скрыта', '20/22 +3']);
  b.socket.fire('delta', { tokens: [goblin('g1', 0)] });
  dom.flush();
  assert.equal(said()[0], '0/7');
});

test('«Убрать павших» of the list takes the GM’s figurines of the order at zero, by fifty in one step; nobody fallen, no button', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  mountTurnQueue(b.table);
  const dead = { vitals: { hp: 0, hpMax: 10, hpTemp: 0, counters: [] } };
  const pack = Array.from({ length: 60 }, (_, i) => token(`r${i}`, 'rat', { vitals: { ...dead.vitals, conditions: [] } }));
  b.connect(snapshot({
    you: { role: 'gm', name: '' }, chars: [gm('yuli', 'Юлий', { kind: 'pc', owner: 'Аня', ...dead }), gm('rat', 'Крыса', { unique: false })], tokens: [token('t1', 'yuli'), ...pack, token('out', 'rat', { vitals: dead.vitals })],
  }));
  b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: ['t1', ...pack.map((x) => x.id)].map((id) => ({ token: id, init: 1 })) } } });
  b.socket.answer('token:remove', () => ({ ok: true }));
  dom.flush();
  click(b.hud.querySelector('.turn-edit'));
  dom.flush();
  click(byText(document.querySelector('.gm-queue'), 'button', 'Убрать павших (60)'));
  await settle();
  const sent = b.socket.requests('token:remove');
  assert.deepEqual(sent.map((r) => r.ids.length), [50, 10]);
  assert.ok(sent[0].step !== undefined && sent[0].step === sent[1].step, 'one press is one step for Ctrl+Z');
  assert.equal(sent.flatMap((r) => r.ids).some((id) => id === 't1' || id === 'out'), false);
  b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: [{ token: 't1', init: 1 }] } } });
  dom.flush();
  assert.equal(byText(document.querySelector('.gm-queue'), 'button', 'Убрать павших (60)') ?? null, null);
});

const rested = async () => {
  await new Promise((done) => setTimeout(done, AGAIN_MS + 400));
  dom.flush();
};

test('two of his own go one after the other: the second tap of a double one ends no second turn, and the button keeps its place', async () => {
  const b = tableBench();
  attachRound(b.table);
  const mine = { kind: 'npc', owner: 'Аня' };
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), sheet('wolf', 'Волк', mine)], tokens: [token('t1', 'yuli'), token('w1', 'wolf')] }));
  const turn = (at) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at, list: [{ token: 't1', init: 3 }, { token: 'w1', init: 1 }] } } });
    dom.flush();
  };
  b.socket.answer('turn:set', () => ({ ok: true }));
  const done = () => b.hud.querySelector('.turn-done');
  turn('t1');
  click(done());
  dom.flush();
  assert.equal(done().disabled, true, 'it stands there for the moment');
  turn('w1');
  assert.equal(done().disabled, true);
  click(done());
  await settle();
  assert.equal(b.socket.requests('turn:set').length, 1);
  await rested();
  assert.equal(done().disabled, false);
  click(done());
  assert.deepEqual(b.socket.requests('turn:set').map((q) => q.op.at), ['t1', 'w1']);
  await rested();
  assert.equal(done(), null);
});

test('a player hears that he is next, then passes his own turn by one press; the button does not come back while nothing else goes', async () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [card('mirra', 'Мирра'), sheet('yuli', 'Юлий'), card('mahito', 'Махито', { kind: 'npc', hp: null })], tokens }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  const turn = async (at, round = 1) => {
    b.socket.fire('delta', { turn: { round, queue: { at, list: [{ token: 'x1' }, { token: 't1', init: 3 }, { token: 'm1' }] } } });
    await settle();
    dom.flush();
  };
  const word = () => b.hud.querySelector('.turn-word');
  const done = () => b.hud.querySelector('.turn-done');
  await turn(null);
  assert.equal(text(word()), 'Записано, ждём ведущего');
  await turn('m1');
  assert.equal(word(), null, 'two before him');
  await turn('x1');
  assert.equal(text(word()), 'Вы следующий');
  assert.equal(b.toasts.at(-1), 'Вы следующий: Юлий');
  assert.equal(done(), null);
  await turn('t1');
  assert.match(text(word()), /Ваш ход\s*Закончил ход/);
  const press = done();
  click(press);
  click(press);
  await settle();
  dom.flush();
  await rested();
  assert.deepEqual(b.socket.requests('turn:set').map((q) => q.op), [{ kind: 'done', round: 1, at: 't1' }]);
  assert.equal(done(), null, 'gone, though his page still shows his turn: one he does not see may be going');
  assert.ok(!b.toasts.some((x) => /скры|не видите/.test(x)));
  await turn('m1');
  await turn('t1');
  assert.ok(done(), 'the game master gave it back');
  await turn('t1', 2);
  assert.ok(done());
  // a refusal brings the button back, with its reason
  b.socket.answer('turn:set', () => ({ ok: false, code: 'rate' }));
  click(done());
  await settle();
  dom.flush();
  assert.ok(done());
  assert.match(b.toasts.at(-1), /Не получилось/);
  b.socket.fire('delta', { turn: { round: 1, over: true } });
  dom.flush();
  assert.equal(b.toasts.at(-1), 'Бой окончен');
  assert.equal(b.hud.querySelector('.turn-strip'), null);
});

test('the helper’s page while one goes whom it does not show: nobody is marked, no word of his own turn, and his turn after it is told again', async () => {
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), card('mahito', 'Махито', { kind: 'npc', hp: null })], tokens: tokens.filter((x) => x.id !== 'x1') }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  const turn = async (at, unseen, list = ['t1', 'm1']) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at, ...(unseen ? { unseen } : {}), list: list.map((token) => ({ token, init: 1 })) } } });
    await settle();
    dom.flush();
  };
  await turn('t1');
  assert.equal(b.toasts.at(-1), 'Ваш ход: Юлий');
  click(b.hud.querySelector('.turn-done'));
  await rested();
  await turn('t1', true);
  assert.equal(b.hud.querySelector('.turn-p.at'), null);
  assert.equal(text(b.hud.querySelector('.turn-word')), 'Ходит тот, кого вы сейчас не видите');
  assert.equal(b.hud.querySelector('.turn-done'), null);
  const before = b.toasts.length;
  await turn('t1');
  assert.deepEqual(b.toasts.slice(before), ['Ваш ход: Юлий']);
  assert.ok(b.hud.querySelector('.turn-done') && b.hud.querySelector('.turn-p.at'));
  await turn(null, true, []);
  assert.equal(text(b.hud.querySelector('.turn-strip')), 'Ходит тот, кого вы сейчас не видите');
});

test('the last of the list is followed by the first; without a figurine of his nobody hears anything', () => {
  const list = ['a', 'b', 'c'].map((id) => ({ token: id }));
  const call = (at, ...mine) => turnCall({ at, list }, (id) => mine.includes(id));
  assert.deepEqual(call('c', 'a'), { now: null, next: 'a' });
  assert.deepEqual(call('a', 'a', 'b'), { now: 'a', next: null });
  assert.deepEqual(call('a'), { now: null, next: null });
  assert.deepEqual(turnCall(undefined, () => true), { now: null, next: null });
});

test('a fallen one lies in the strip and in the list; a player who goes after it is promised nothing, for the turn may stop there', () => {
  const list = [{ token: 'm1' }, { token: 'x1' }, { token: 't1' }];
  const strip = (npc, extra) => {
    const b = tableBench();
    attachRound(b.table);
    b.connect(snapshot({
      chars: [card('mirra', 'Мирра', { hp: { hp: 0, hpMax: 20, hpTemp: 0 } }), sheet('yuli', 'Юлий'), card('mahito', 'Махито', { kind: 'npc', owner: null, hp: null, ...npc })],
      tokens: [token('m1', 'mirra'), token('t1', 'yuli'), token('x1', 'mahito', extra)],
    }));
    b.socket.fire('delta', { turn: { round: 1, queue: { at: 'm1', list } } });
    dom.flush();
    return [faces(b).map((f) => f.classList.contains('down')), names(b), text(b.hud.querySelector('.turn-word') ?? { textContent: '' })];
  };
  assert.deepEqual(strip({}, { wounds: 'low', down: true }), [[true, true, false], ['Мирра: 0 хитов', 'Махито: 0 хитов', 'Юлий'], '']);
  assert.deepEqual(strip({}, {}), [[true, false, false], ['Мирра: 0 хитов', 'Махито', 'Юлий'], ''], 'he is not told, and nothing says it');

  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('yuli', 'Юлий'), gm('gob', 'Гоблин', { kind: 'npc', owner: null, vitals: { hp: 0, hpMax: 7, hpTemp: 5, counters: [] } })], tokens: [token('t1', 'yuli'), token('g1', 'gob')] }));
  b.socket.fire('delta', { turn: { round: 1, queue: { at: 't1', list: [{ token: 't1' }, { token: 'g1' }] } } });
  dom.flush();
  click(byText(b.hud, '.turn-edit', 'Список'));
  assert.deepEqual(document.querySelectorAll('.gm-queue-row').map((x) => x.classList.contains('down')), [false, true]);
});

test('«Закончить бой» asks first, by rounds alone too, and takes off only what is ticked', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  const poisoned = { id: 'poisoned', n: null, rounds: { left: 2, of: 3 } };
  const chars = [gm('mirra', 'Мирра', { conditions: [poisoned, { id: 'prone', n: null, rounds: null }] }), gm('yuli', 'Юлий'), gm('mahito', 'Махито', { kind: 'npc' })];
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: chars.slice(1), tokens }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  dom.flush();
  const button = () => b.hud.querySelector('.turn-end');
  assert.equal(button(), null, 'nothing to end');
  b.socket.fire('delta', { turn: { round: 3 }, chars });
  dom.flush();
  click(button());
  dom.flush();
  const box = () => document.querySelector('.gm-end');
  assert.match(text(box()), /Снять состояния и эффекты со сроком \(1\)\s*Отравлен: Мирра/);
  assert.doesNotMatch(text(box()), /порядок ходов|зоны/);
  assert.deepEqual(b.socket.requests('turn:set'), [], 'asked, not done');
  click(box().querySelector('.gm-end-do'));
  await settle();
  const ops = () => b.socket.requests('turn:set').map((q) => q.op);
  assert.deepEqual(ops(), [{ kind: 'end' }]);
  // the fight is over, the poison is not: the button waits for it
  b.socket.fire('delta', { turn: { round: 1, over: true } });
  dom.flush();
  click(button());
  dom.flush();
  assert.equal(box().querySelector('.gm-end-do').disabled, true);
  const check = box().querySelector('input');
  check.checked = true;
  check.dispatchEvent(new Event('change', { bubbles: true }));
  dom.flush();
  click(box().querySelector('.gm-end-do'));
  await settle();
  assert.deepEqual(ops().at(-1), { kind: 'end', conditions: true });
  b.socket.fire('delta', { chars: [gm('mirra', 'Мирра', { rev: 9 })] });
  dom.flush();
  assert.equal(button(), null);
});

test('after the fight the bar of the GM keeps «Новый бой» alone, by turns or by rounds, and what still lasts', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  const chars = [gm('mirra', 'Мио'), gm('yuli', 'Рин'), gm('mahito', 'Гоблин', { kind: 'npc' })];
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars, tokens }));
  b.socket.answer('turn:set', () => ({ ok: true }));
  const ops = () => b.socket.requests('turn:set').map((q) => q.op);
  const turn = (t, more = {}) => {
    b.socket.fire('delta', { turn: t, ...more });
    dom.flush();
  };
  const bar = () => b.hud.querySelector('.turn-bar').querySelectorAll('button').map((x) => text(x));
  turn({ round: 3 });
  assert.ok(bar().includes('Следующий раунд'));
  turn({ round: 1, over: true });
  assert.deepEqual(bar(), ['Новый бой'], 'no round, no «Следующий раунд»');
  const pick = async (label) => {
    click(b.hud.querySelector('.turn-new'));
    dom.flush();
    click(byText(document.querySelector('.turn-kinds'), 'button', label));
    await settle();
  };
  await pick('По порядку ходов');
  assert.deepEqual(ops().at(-1), { kind: 'queue', on: true });
  await pick('По раундам');
  assert.deepEqual(ops().at(-1), { kind: 'next', round: 1 });
  turn({ round: 1, over: true }, { chars: [gm('mirra', 'Мио', { rev: 5, conditions: [{ id: 'poisoned', n: null, rounds: { left: 2, of: 3 } }] })] });
  assert.deepEqual(bar(), ['Новый бой', 'Ещё длится (1)']);
  turn({ round: 2 });
  assert.ok(bar().includes('Следующий раунд') && bar().includes('Закончить бой'));
});

test('on a phone held sideways the fight is one row: who goes, the next and the buttons of the turn; a press opens the rest', (t) => {
  const was = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = was; });
  let sideways = true;
  const turned = new Set();
  globalThis.matchMedia = (media) => ({ media, get matches() { return sideways; }, addEventListener: (_, fn) => { if (!media.includes('760px')) turned.add(fn); }, removeEventListener() {} });
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  const chars = [gm('mirra', 'Мирра'), gm('yuli', 'Юлий'), gm('mahito', 'Махито', { kind: 'npc' })];
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars, tokens }));
  const queue = (at) => {
    b.socket.fire('delta', { turn: { round: 1, queue: { at, list: ['x1', 't1', 'm1'].map((token) => ({ token, init: 5 })) } } });
    dom.flush();
  };
  const all = () => b.hud.querySelector('.turn-all');
  const folded = () => b.hud.querySelector('.turn-bar-host').classList.contains('fold');
  queue(null);
  assert.equal(names(b).length, 3, 'before the first turn the order is still being made');
  assert.deepEqual([folded(), all()], [false, null]);
  queue('m1');
  assert.deepEqual(names(b), ['Мирра', 'Махито'], 'after the last comes the first');
  assert.deepEqual([folded(), all().getAttribute('aria-expanded')], [true, 'false']);
  click(all());
  dom.flush();
  assert.deepEqual([names(b).length, folded(), all().getAttribute('aria-expanded')], [3, false, 'true']);
  queue('x1');
  assert.equal(names(b).length, 3, 'opened, it stays so while the turns pass');
  click(all());
  dom.flush();
  assert.deepEqual(names(b), ['Махито', 'Юлий']);
  sideways = false;
  for (const fn of turned) fn();
  dom.flush();
  assert.deepEqual([names(b).length, folded(), all()], [3, false, null], 'stood up again');
});

test('a player with two in the order has nothing to open on his phone', (t) => {
  const was = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = was; });
  globalThis.matchMedia = (media) => ({ media, matches: true, addEventListener() {}, removeEventListener() {} });
  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), card('mirra', 'Мирра')], tokens: [token('t1', 'yuli'), token('m1', 'mirra')] }));
  b.socket.fire('delta', { turn: { round: 1, queue: { at: 't1', list: [{ token: 't1', init: 4 }, { token: 'm1', init: 3 }] } } });
  dom.flush();
  assert.equal(b.hud.querySelector('.turn-all'), null);
  assert.ok(b.hud.querySelector('.turn-done'), 'his own button stays in sight');
  // one he does not see goes: all he knows of stand there, in the same one row
  b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list: [{ token: 't1', init: 4 }, { token: 'm1', init: 3 }] } } });
  dom.flush();
  assert.equal(names(b).length, 2);
  assert.ok(b.hud.querySelector('.turn-bar-host').classList.contains('fold'));
});

test('a strip wider than its room tells of more at its ends, and brings whose turn it is to its middle once, not after every paint', async () => {
  const { createTurnMiddle, moreOf } = await import('./turn-scroll.ts');
  assert.deepEqual(moreOf({ scrollLeft: 0, clientWidth: 300, scrollWidth: 300 }), { back: false, on: false });
  assert.deepEqual(moreOf({ scrollLeft: 0, clientWidth: 300, scrollWidth: 800 }), { back: false, on: true });
  assert.deepEqual(moreOf({ scrollLeft: 200, clientWidth: 300, scrollWidth: 800 }), { back: true, on: true });
  assert.deepEqual(moreOf({ scrollLeft: 499.5, clientWidth: 300, scrollWidth: 800 }), { back: true, on: false });

  const b = tableBench();
  attachRound(b.table);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), card('mirra', 'Мирра')], tokens: [token('t1', 'yuli'), token('m1', 'mirra')] }));
  b.socket.fire('delta', { turn: { round: 1, queue: { at: 'm1', list: [{ token: 't1' }, { token: 'm1' }] } } });
  dom.flush();
  const list = b.hud.querySelector('.turn-list');
  const box = list.parentElement;
  Object.assign(list, { clientWidth: 300, scrollWidth: 800, scrollLeft: 0 });
  faces(b).forEach((f, i) => Object.defineProperties(f, { offsetLeft: { value: i * 500 }, offsetWidth: { value: 40 } }));
  const middle = createTurnMiddle();
  middle(b.hud);
  assert.equal(list.scrollLeft, 370);
  assert.ok(box.classList.contains('more-back') && box.classList.contains('more-on'));
  list.scrollLeft = 0;
  middle(b.hud);
  assert.equal(list.scrollLeft, 0, 'the hand looks at the others meanwhile');
  assert.ok(!box.classList.contains('more-back'));
  list.clientWidth = 200;
  middle(b.hud);
  assert.equal(list.scrollLeft, 420, 'a panel took of its room');
  click(box.querySelector('.turn-more.on'));
  assert.equal(list.scrollLeft, 570);
});

test('measuring the strip without its limit takes nothing from where it was scrolled to', async () => {
  const { mountTurnBar } = await import('./turn-bar.ts');
  const b = tableBench();
  const host = document.createElement('div');
  // with the limit lifted all the portraits fit, and the browser puts the strip back to its beginning
  const width = () => {
    const list = host.querySelector('.turn-list');
    if (list && host.style.maxWidth === '') list.scrollLeft = 0;
    return 400;
  };
  const bar = mountTurnBar(host, b.table, { width });
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), card('mirra', 'Мирра')], tokens: [token('t1', 'yuli'), token('m1', 'mirra')] }));
  b.socket.fire('delta', { turn: { round: 1, queue: { at: 'm1', list: [{ token: 't1' }, { token: 'm1' }] } } });
  dom.flush();
  const list = host.querySelector('.turn-list');
  Object.assign(list, { clientWidth: 235, scrollWidth: 800, scrollLeft: 0 });
  Object.defineProperties(host.querySelector('.turn-p.at'), { offsetLeft: { value: 212 }, offsetWidth: { value: 34 } });
  const layout = () => {
    bar.measure();
    bar.place({ form: 'window', room: 366 });
  };
  layout();
  const there = list.scrollLeft;
  assert.ok(there > 0);
  layout();
  assert.equal(list.scrollLeft, there);
  list.scrollLeft = 40;
  layout();
  assert.equal(list.scrollLeft, 40, 'where the hand left it');
  bar.dispose();
});

test('names that begin alike are told apart on the faces, and the one who goes is named in words', () => {
  assert.deepEqual([...faceLetters(['Гром', 'гоблин', 'Рин', 'гоблин']).values()], ['Гр', 'Го', 'Р']);
  assert.deepEqual([...faceLetters(['гоблин', 'гоблин-шаман', 'Гром', 'Гроб']).values()], ['Г', 'Гш', 'Гм', 'Гб']);
  assert.deepEqual([...faceLetters(['', 'Огр', 'огр']).values()], ['?', 'О', 'О']);
  assert.deepEqual([...faceLetters(['Тор', 'Тора']).values()], ['Т', 'Та']);
  assert.deepEqual([...faceLetters(['гоблин', 'Громовержец', 'Гром']).values()], ['Го', 'Гв', 'Г']);
  assert.deepEqual([...faceLetters(['Г', 'Гг', 'Ггг', '?', '']).values()].length, 5);
  // whoever stands there, no two names share a face, and the order they stand in changes none
  const all = ['гоблин', 'гоблин-шаман', 'гоблин-вождь', 'Гром', 'Громовержец', 'Гроб', 'Тор', 'Тора', 'Аня', 'Г', 'Гг', 'Ггг', 'Г г', '**', '*', '?', ''];
  for (let set = 0; set < 1 << all.length; set += 7) {
    const names = all.filter((_, i) => set & (1 << i));
    const faces = faceLetters(names);
    assert.equal(new Set(faces.values()).size, names.length, `${names}: ${[...faces.values()]}`);
    if (set % 11 === 0) for (const [name, face] of faceLetters([...names].reverse())) assert.equal(face, faces.get(name), names.join());
  }

  const b = tableBench();
  attachRound(b.table);
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  const goblin = (id, label) => token(id, 'goblin', { label, vitals, conditions: [] });
  b.connect(snapshot({ chars: [sheet('grom', 'Гром'), card('goblin', 'гоблин', { kind: 'npc', unique: false, hp: null })], tokens: [token('t1', 'grom'), goblin('g1', 'гоблин 1'), goblin('g2', 'гоблин 2'), goblin('g3', 'Огр')] }));
  const go = (at) => b.delta({ turn: { round: 1, queue: { at, list: [{ token: 't1', init: 9 }, { token: 'g1' }, { token: 'g2' }, { token: 'g3' }, { token: 'g4', known: { name: 'гоблин 4', n: 4, look: { color: '#336633' }, portrait: null } }] } } });
  const words = () => b.hud.querySelectorAll('.turn-who, .turn-word').map((x) => text(x));
  go('g2');
  assert.deepEqual(faces(b).map((f) => text(f.querySelector('.avatar'))), ['Гр', 'Го', 'Го', 'О', 'Го']);
  assert.deepEqual(words(), ['Ходит: гоблин 2']);
  go('g3');
  assert.deepEqual(words(), ['Ходит: Огр']);
  go('g4');
  assert.deepEqual(words(), ['Ходит: гоблин 4', 'Вы следующий']);
  go('t1');
  assert.match(words().join(), /^Ваш ход/);
  assert.equal(b.toasts.includes('гоблин 1'), false);
  dom.setMedia(PHONE, true);
  click(faces(b)[1]);
  assert.equal(b.toasts.at(-1), 'гоблин 1', 'a finger reads the name by a press');
});
