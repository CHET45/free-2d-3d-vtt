import { byText, click, dom, press, text } from '../table/ui/fake-html.mjs';
import { gm, snapshot, tableBench, settle } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountPlaySession } = await import('./play-session.ts');
const initial = { rev: 0, active: false, id: null, startedAt: null, stoppedAt: null, hasStart: false };
const active = { rev: 1, active: true, id: 'session-1', startedAt: 1795125600000, stoppedAt: null, hasStart: true };
beforeEach(() => dom.reset());

function setup(status = initial, connected = true) {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const opens = [];
  const view = mountPlaySession(host, b.table, { open: () => opens.push('scene') });
  if (connected) b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), playSession: status });
  const button = (label) => byText(host, 'button', label);
  const modal = () => document.body.querySelector('.gm-play-dialog');
  const confirm = () => modal()?.querySelector('[data-play-confirm]');
  return { ...b, host, view, opens, button, modal, confirm, requests: () => b.socket.requests('session:control') };
}

test('the GM sees paused session controls; no mutation is sent by mount, opening confirmation, cancellation or Escape', async () => {
  const b = setup();
  assert.match(text(b.host), /Сессия не начата/);
  assert.equal(b.button('Начать сессию').disabled, false);
  assert.equal(b.button('Остановить сессию').disabled, true);
  assert.equal(b.button('Вернуть к началу').disabled, true);
  click(b.button('Начать сессию'));
  assert.match(text(b.modal()), /Текущее состояние мира станет точкой начала/);
  assert.deepEqual(b.requests(), []);
  click(byText(b.modal(), 'button', 'Отмена'));
  assert.equal(b.modal(), null);
  click(b.button('Начать сессию'));
  press(b.modal(), 'Escape');
  assert.equal(b.modal(), null);
  assert.deepEqual(b.requests(), []);
  b.view.dispose();
});

test('the evening of a table already known begins with one line: the scene, who is there, «Начать сессию»; once a day', async () => {
  const chars = [{ ...gm('hero', 'Рин', { kind: 'pc', owner: 'Аня' }) }];
  const at = (o = {}, status = initial, { campaign = 'mine', greeted = false } = {}) => {
    const b = tableBench({ role: 'gm', name: '' });
    const name = document.createElement('b');
    name.className = 'sh-scene-name';
    name.textContent = 'Двор';
    b.table.ctx.ui.shell.top.appendChild(name);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = mountPlaySession(host, b.table, { open() {} });
    const snap = snapshot({ you: { role: 'gm', name: '' }, chars, ...o });
    b.connect({ ...snap, table: { ...snap.table, turn: o.turn ?? null }, roster: [{ name: 'Аня', screens: 1 }, { name: 'Гром', screens: 0 }], playSession: status });
    dom.flush();
    assert.equal(document.querySelector('.gm-evening'), null, 'not before the campaign is known');
    view.campaign(campaign, greeted);
    dom.flush();
    return { ...b, view, line: () => document.querySelector('.gm-evening') };
  };
  const next = (b) => b.view.dispose();
  const forget = (b) => { next(b); localStorage.clear(); };

  localStorage.clear();
  let b = at({ chars: [] });
  assert.equal(b.line(), null, 'the first day of a new table');
  next(b);
  b = at();
  assert.equal(b.line(), null, 'the rest of that day too');
  forget(b);

  b = at();
  assert.match(text(b.line()), /^Двор · за столом: Аня\s/);
  click(byText(b.line(), 'button', 'Начать сессию'));
  assert.match(text(document.querySelector('.gm-play-dialog')), /Начать сессию\?/);
  assert.deepEqual(b.socket.requests('session:control'), [], 'it asks as the button of «Сцена» does');
  b.socket.fire('session:state', active);
  dom.flush();
  assert.equal(b.line(), null, 'begun: nothing more to say');
  next(b);
  b = at();
  assert.equal(b.line(), null, 'seen today');
  next(b);
  b = at({}, initial, { campaign: 'another' });
  assert.ok(b.line(), 'another campaign at the same address has an evening of its own');
  forget(b);
  b = at({}, initial, { greeted: true });
  assert.equal(b.line(), null, '«С чего начать» greets him already');
  forget(b);

  b = at();
  click(b.line().querySelector('.gm-evening-close'));
  assert.equal(b.line(), null);
  forget(b);

  for (const [o, status, why] of [
    [{ turn: { round: 3 } }, initial, 'a fight goes on'],
    [{}, active, 'the session is recorded'],
    [{}, { ...active, active: false, stoppedAt: Date.now() }, 'the evening is over'],
  ]) {
    b = at(o, status);
    assert.equal(b.line(), null, why);
    forget(b);
  }
});

test('a fight that begins with nothing recorded offers the session once a day, and takes the line back when it ends', () => {
  const begin = (status = initial, turn = null) => {
    const b = tableBench({ role: 'gm', name: '' });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = mountPlaySession(host, b.table, { open() {} });
    const snap = snapshot({ you: { role: 'gm', name: '' } });
    b.connect({ ...snap, table: { ...snap.table, turn }, playSession: status });
    view.campaign('mine', true);
    const turnTo = (next) => (b.socket.fire('delta', { turn: next }), dom.flush());
    dom.flush();
    return { ...b, view, turnTo, line: () => document.querySelector('.gm-evening') };
  };
  const queue = { at: null, list: [] };
  const next = (b) => (b.view.dispose(), localStorage.clear());
  localStorage.clear();

  let b = begin();
  assert.equal(b.line(), null);
  b.turnTo({ round: 1, queue });
  assert.match(text(b.line()), /^Бой начался, а сессия не записывается\s/);
  click(byText(b.line(), 'button', 'Начать сессию'));
  assert.match(text(document.querySelector('.gm-play-dialog')), /Начать сессию\?/);
  b.turnTo({ round: 1 });
  assert.equal(b.line(), null, 'the fight is over');
  b.turnTo({ round: 1, queue });
  assert.equal(b.line(), null, 'said once today');
  next(b);

  for (const [status, turn, why] of [
    [active, null, 'it is recorded'],
    [{ ...active, active: false, stoppedAt: Date.now() }, null, 'the GM stopped it himself today'],
    [initial, { round: 2, queue }, 'the fight was there when the page opened'],
  ]) {
    b = begin(status, turn);
    b.turnTo({ round: 3, queue });
    assert.equal(b.line(), null, why);
    next(b);
  }
});

test('«Пауза стола» stands beside the session and turns over with it or without it', () => {
  const b = setup();
  b.socket.answer('settings', () => ({ ok: true }));
  const pause = () => b.button('Пауза стола');
  assert.equal(pause().getAttribute('aria-pressed'), 'false');
  click(pause());
  assert.deepEqual(b.socket.sent.filter((m) => m.event === 'settings').map((m) => m.req), [{ paused: true }]);
  b.socket.fire('settings', { ...b.table.store.settings(), paused: true });
  dom.flush();
  assert.equal(pause().getAttribute('aria-pressed'), 'true');
  assert.deepEqual(b.requests(), [], 'the recording is another matter');
  b.view.dispose();
});

test('only a return to the start says what leaves the journal and where it stays', () => {
  for (const [state, label, says] of [[initial, 'Начать сессию', false], [active, 'Вернуть к началу', true], [active, 'Остановить сессию', false]]) {
    const b = setup(state);
    click(b.button(label));
    assert.equal(/уйдут из журнала, но останутся в её записи/.test(text(b.modal())), says, label);
    b.view.dispose();
  }
});

test('confirm sends one revision-bound start despite double click and shows recording state and time without a technical identifier', async () => {
  const b = setup();
  b.socket.answer('session:control', () => ({ ok: true, status: active }));
  click(b.button('Начать сессию'));
  const confirm = b.confirm();
  click(confirm); click(confirm);
  assert.deepEqual(b.requests(), [{ action: 'start', rev: 0 }]);
  assert.equal(b.button('Начать сессию').disabled, true);
  await settle();
  assert.match(text(b.host), /Запись идёт/);
  assert.ok(!text(b.host).includes(active.id));
  assert.ok(b.host.querySelector('time'));
  assert.equal(b.button('Остановить сессию').disabled, false);
  assert.equal(b.button('Вернуть к началу').disabled, false);
  b.view.dispose();
});

test('cancelling each action leaves the world untouched, including return-to-start while recording', () => {
  for (const [state, label] of [[initial, 'Начать сессию'], [active, 'Остановить сессию'], [active, 'Вернуть к началу']]) {
    const b = setup(state);
    click(b.button(label));
    assert.ok(b.modal());
    click(byText(b.modal(), 'button', 'Отмена'));
    assert.deepEqual(b.requests(), []);
    assert.equal(b.modal(), null);
    b.view.dispose();
  }
});

test('a failed reset keeps the displayed session and permits an explicit new attempt without auto retrying', async () => {
  const b = setup(active);
  b.socket.answer('session:control', () => ({ ok: false, code: 'bad-input', msg: 'Точка начала не прошла проверку' }));
  click(b.button('Вернуть к началу')); click(b.confirm());
  await settle();
  assert.equal(b.requests().length, 1);
  assert.match(text(b.host), /Точка начала не прошла проверку/);
  assert.match(text(b.host), /Запись идёт/);
  assert.ok(!text(b.host).includes(active.id));
  assert.equal(b.button('Вернуть к началу').disabled, false);
  b.view.dispose();
});

test('a timeout reports an unconfirmed outcome without saying the world was unchanged and never retries', async () => {
  const b = setup(active);
  click(b.button('Вернуть к началу')); click(b.confirm());
  const request = b.socket.waiting.find((p) => p.event === 'session:control');
  assert.ok(request);
  request.done(new Error('timeout'));
  await settle();
  assert.equal(b.requests().length, 1);
  assert.match(text(b.host), /Ответ не получен/);
  assert.match(text(b.host), /Проверьте состояние сессии/);
  b.view.dispose();
});

test('a return to the start after an evening on several scenes names those it leaves as they are', () => {
  for (const [more, says] of [
    [{}, []],
    [{ others: ['Крипта', 'Зал'] }, [/Вернётся только эта сцена/, /\(«Крипта», «Зал»\)/, /журнал у всех сцен общие/]],
    [{ fogStays: true }, [/Разведанное в тумане войны останется как есть/]],
    [{ others: ['Крипта'], came: true }, [/когда стол впервые пришёл на неё/, /\(«Крипта»\)/]],
  ]) {
    const b = setup({ ...active, ...more });
    click(b.button('Вернуть к началу'));
    const said = text(b.modal());
    for (const re of says) assert.match(said, re);
    assert.equal(/впервые/.test(said), more.came === true);
    assert.equal(/Разведанное/.test(said), more.fogStays === true);
    assert.equal(/Вернётся только/.test(said), more.others !== undefined);
    b.view.dispose();
  }
});

test('with the fog of war on the question says that what was explored goes back too', () => {
  for (const [fog, more, says] of [[true, {}, /Разведанное в тумане войны вернётся к началу/], [true, { fogStays: true }, /Разведанное в тумане войны останется как есть/], [false, {}, null]]) {
    const b = setup({ ...active, ...more }, false);
    const snap = snapshot({ you: { role: 'gm', name: '' } });
    b.connect({ ...snap, table: { ...snap.table, campaign: { ...snap.table.campaign, fog } }, playSession: { ...active, ...more } });
    click(b.button('Вернуть к началу'));
    const said = text(b.modal()).match(/Разведанное[^.:]*/g) ?? [];
    assert.equal(said.length, says === null ? 0 : 1);
    if (says !== null) assert.match(said[0], says);
    b.view.dispose();
  }
});

test('stop and reset have distinct confirmations; active reset says recording stops and preserves inventory and records', async () => {
  const b = setup(active);
  click(b.button('Остановить сессию'));
  assert.match(text(b.modal()), /Остановить сессию/);
  assert.match(text(b.modal()), /запись событий/);
  click(byText(b.modal(), 'button', 'Отмена'));
  click(b.button('Вернуть к началу'));
  assert.match(text(b.modal()), /Запись будет остановлена/);
  assert.match(text(b.modal()), /позиции, объекты, хиты, счётчики и эффекты/);
  assert.match(text(b.modal()), /Инвентарь и записи сохранятся/);
  assert.deepEqual(b.requests(), []);
  b.socket.answer('session:control', () => ({ ok: true, status: { ...active, rev: 2, active: false, stoppedAt: 1795125660000 } }));
  click(b.confirm());
  await settle();
  assert.deepEqual(b.requests(), [{ action: 'reset', rev: 1 }]);
  assert.match(text(b.host), /Запись остановлена/);
  click(b.button('Начать сессию'));
  assert.match(text(b.modal()), /Новая точка начала заменит предыдущую/);
  b.view.dispose();
});

test('a state update invalidates an open confirmation and an old button cannot submit; stale replies never retry', async () => {
  const b = setup(active);
  click(b.button('Вернуть к началу'));
  const oldConfirm = b.confirm();
  b.socket.fire('session:state', { ...active, rev: 2, active: false });
  dom.flush();
  click(oldConfirm);
  assert.deepEqual(b.requests(), []);
  assert.equal(b.modal(), null);
  assert.match(text(b.host), /Состояние сессии изменилось/);
  b.socket.answer('session:control', () => ({ ok: false, code: 'stale', msg: 'Состояние изменилось на другом экране' }));
  click(b.button('Начать сессию')); click(b.confirm());
  await settle();
  assert.deepEqual(b.requests(), [{ action: 'start', rev: 2 }]);
  assert.match(text(b.host), /Состояние изменилось на другом экране/);
  b.view.dispose();
});

test('disconnection disables actions and cancels a confirmation; the top chip only opens the scene panel', () => {
  const b = setup(active);
  click(byText(b.app.ctx.ui.shell.top, 'button', 'Сессия'));
  assert.deepEqual(b.opens, ['scene']);
  assert.deepEqual(b.requests(), []);
  click(b.button('Вернуть к началу'));
  b.drop();
  assert.equal(b.modal(), null);
  assert.equal(b.button('Начать сессию').disabled, true);
  assert.equal(b.button('Остановить сессию').disabled, true);
  assert.equal(b.button('Вернуть к началу').disabled, true);
  b.view.dispose();
});

test('the confirmation lives on the page body, never inside the bottom panel, whose transform would pin a fixed backdrop to it', () => {
  const b = setup();
  click(b.button('Начать сессию'));
  const back = b.modal()?.parentElement?.parentElement;
  assert.equal(back?.parentElement, document.body);
  assert.equal(b.hud.querySelector('.gm-play-dialog'), null);
});

test('a recording that does not reach the disk is said in the section and on the chip, until it goes on', () => {
  const b = setup({ ...active, trouble: { stopped: false, why: 'нет места на диске' } });
  assert.match(text(b.host), /Запись не идёт/);
  assert.match(text(b.host), /События не записываются: нет места на диске/);
  assert.match(text(document.body), /Сессия: не записывается/);
  assert.equal(b.button('Остановить сессию').disabled, false);
  b.socket.fire('session:state', active);
  dom.flush();
  assert.match(text(b.host), /Запись идёт/);
  assert.ok(!text(b.host).includes('не записываются'));
  b.socket.fire('session:state', { ...active, trouble: { stopped: true, why: 'нет места на диске' } });
  dom.flush();
  assert.match(text(b.host), /остановите сессию и начните новую/);
  b.view.dispose();
});

test('the menu «⋯» has the session too, with its state of the moment: a narrow screen hides the button of the top row beside an open dock', () => {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  const rows = [];
  let opened = 0;
  const view = mountPlaySession(document.createElement('div'), b.table, { open: () => opened++, menu: (def) => { rows.push(def); return () => rows.pop(); } });
  assert.equal(rows[0].label, 'Сессия: нет связи');
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), playSession: active });
  assert.equal(rows[0].label, 'Сессия: идёт');
  rows[0].run();
  assert.equal(opened, 1);
  view.dispose();
  assert.equal(rows.length, 0);
});
