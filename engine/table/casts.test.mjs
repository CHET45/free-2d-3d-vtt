// The socket side of a cast: a cast plays once the clock is measured, a snapshot syncs the running set, a stop
// reaches the runtime, a request waits 1500 ms and a refusal becomes one Russian toast. Wire, runtime and clock
// are stand-ins.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { attachCasting } from './casts.ts';

function setup({ gm = false, answer = { ok: true, id: 'c1', at: 5, audience: 'all' } } = {}) {
  const handlers = new Map();
  const sent = [];
  const played = [];
  const toasts = [];
  const late = [];
  const abouts = [];
  let synced;
  const whenSynced = new Promise((r) => (synced = r));
  const wire = {
    connected: () => true,
    on: (event, fn) => handlers.set(event, fn),
    onLink: () => {},
    request: async (event, req, ms, heard) => {
      sent.push([event, req, ms]);
      late.push((res = { ok: true, id: 'c1', at: 5, audience: 'all' }) => heard(res));
      return typeof answer === 'function' ? answer(event, req) : answer;
    },
    volatile: () => {},
  };
  const fx = {
    play: (ev) => played.push(['play', ev.id]),
    sync: (events) => played.push(['sync', events.map((e) => e.id)]),
    stop: (id, ms) => played.push(['stop', id, ms]),
    stopServer: (ms) => played.push(['stopServer', ms]),
  };
  const clock = { now: () => 0, synced: false, whenSynced: () => whenSynced, measure: async () => {}, dispose: () => {} };
  const casting = attachCasting({ wire, fx, clock, toast: (t, about) => (toasts.push(t), abouts.push(about)), gm, name: () => 'Синий' });
  return { casting, handlers, sent, played, toasts, abouts, late, sync: () => synced() };
}

const tick = () => new Promise((r) => setImmediate(r));
const event = (id, gm, caster = 'me') => ({ id, name: 'Синий', gm, caster: { token: caster } });

test('the latest snapshot supersedes casts queued before it while waiting for the first clock measurement', async () => {
  const s = setup();
  s.handlers.get('cast')(event('a'));
  s.casting.snapshot([event('b')]);
  await tick();
  assert.deepEqual(s.played, []);
  s.sync();
  await tick();
  assert.deepEqual(s.played, [['sync', ['b']]]);
});

test('cast:stop stops one cast in 150 ms, or every server cast for null', async () => {
  const s = setup();
  s.handlers.get('cast:stop')('a');
  s.handlers.get('cast:stop')(null);
  assert.deepEqual(s.played, [['stop', 'a', 150], ['stopServer', 150]]);
});

test('casts in the latest snapshot and newer arriving casts both survive the snapshot epoch boundary', async () => {
  const s = setup();
  s.casting.snapshot([event('current')]);
  s.handlers.get('cast')(event('new'));
  s.sync();
  await tick();
  assert.deepEqual(s.played, [['sync', ['current']], ['play', 'new']]);
});

test('a request goes out with a 1500 ms timeout and returns the ack', async () => {
  const s = setup();
  const req = { ability: 'zap', caster: 'me', aim: { token: null, point: null, targets: [], dest: null } };
  const res = await s.casting.request(req);
  const { rid, ...sent } = s.sent[0][1];
  assert.equal(typeof rid, 'string');
  assert.deepEqual([s.sent.length, s.sent[0][0], sent, s.sent[0][2]], [1, 'cast', req, 1500]);
  assert.deepEqual(res, { ok: true, id: 'c1', at: 5, audience: 'all' });
  assert.deepEqual(s.toasts, []);
});

test('every refusal code has its Russian toast', async () => {
  const texts = {
    'not-found': 'Способность недоступна',
    'bad-input': 'Не удалось применить: проверьте цель',
    rate: 'Слишком часто',
    limit: 'Сейчас идёт слишком много эффектов',
    act: 'Сейчас ваш персонаж не может действовать',
    timeout: 'Сервер не ответил, приём мог сработать. Примените ещё раз: дважды он не сработает',
    offline: 'Нет связи с сервером',
  };
  for (const [code, text] of Object.entries(texts)) {
    const s = setup({ answer: { ok: false, code } });
    const res = await s.casting.request({ ability: 'zap', caster: 'me', aim: {} });
    assert.equal(res.code, code);
    assert.deepEqual(s.toasts, [text]);
  }
});

test('a cast without an answer goes again under the same id; its late answer changes the words, and who has read them casts anew', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  let silent = true;
  const s = setup({ answer: () => (silent ? { ok: false, code: 'timeout' } : { ok: true, id: 'c1', at: 5, audience: 'all' }) });
  const press = () => s.casting.request({ ability: 'zap', caster: 'me', aim: {} });
  const rids = () => s.sent.map(([, req]) => req.rid);
  await press();
  silent = false;
  await press();
  assert.equal(rids()[0], rids()[1]);
  assert.equal(s.toasts.at(-1), 'Приём уже сработал с прошлого раза. Чтобы применить его снова, нажмите ещё раз');
  await press();
  assert.notEqual(rids()[1], rids()[2], 'pressed by those words: a new one, at once');
  assert.equal(s.toasts.length, 2, 'an answered one says nothing');
  silent = true;
  await press();
  s.handlers.get('cast')(event('a'));
  await press();
  assert.equal(rids().at(-1), rids().at(-2), 'somebody else, or another ability, had the figurine cast');
  s.late.at(-1)();
  assert.equal(s.toasts.at(-1), 'Приём «Синий» всё-таки сработал');
  assert.equal(new Set(s.abouts).size, 1, 'each takes the place of the one before');
  assert.notEqual(s.abouts[0], undefined);
  const n = s.sent.length;
  silent = false;
  assert.equal((await press()).ok, true);
  assert.equal(s.sent.length, n, 'pressed by the words that just went: nothing is sent');
  await press();
  assert.equal(s.sent.length, n + 1);
  assert.notEqual(rids().at(-1), rids().at(-2));
  silent = true;
  await press();
  s.late.at(-1)({ ok: false, code: 'range' });
  assert.equal(s.toasts.at(-1), 'Цель вне дальности');
});

test('the cast before was refused with its answer lost: the next press works, and the words «примените ещё раз» go', async () => {
  const answers = [{ ok: false, code: 'timeout' }, { ok: false, code: 'counter' }, { ok: true, id: 'c1', at: 5, audience: 'all' }];
  const s = setup({ answer: () => answers.shift() });
  const press = () => s.casting.request({ ability: 'zap', caster: 'me', aim: {} });
  await press();
  assert.equal((await press()).ok, true);
  assert.deepEqual([s.toasts.length, s.toasts[1], s.abouts[1] === s.abouts[0]], [2, '', true]);
});

test('what a cast sets going is told of once for each that worked: by its answer, its late answer, or the press after it', async () => {
  let answer = { ok: false, code: 'timeout' };
  const s = setup({ answer: () => answer });
  const told = [];
  const press = (n) => s.casting.request({ ability: 'zap', caster: 'me', aim: {} }, () => told.push(n));
  const OK = { ok: true, id: 'c1', at: 5, audience: 'all' };
  await press(1);
  assert.deepEqual(told, []);
  s.late.at(-1)();
  assert.deepEqual(told, [1], 'by the late answer');
  answer = OK;
  await press(2);
  assert.deepEqual(told, [1], 'a press in the same second is the cast before');
  await press(3);
  assert.deepEqual(told, [1, 3]);
  answer = { ok: false, code: 'timeout' };
  await press(4);
  await press(5);
  answer = { ok: false, code: 'rate' };
  await press(6);
  answer = OK;
  await press(7);
  assert.deepEqual(told, [1, 3, 7], 'the answer was lost for good: by the press that learnt of it, for a page that came back');
  s.late.at(-1)();
  assert.deepEqual(told, [1, 3, 7]);
  answer = { ok: false, code: 'timeout' };
  await press(8);
  s.late.at(-1)({ ok: false, code: 'range' });
  answer = OK;
  await press(9);
  assert.deepEqual(told, [1, 3, 7, 9]);
});

test('a preview of the GM without an answer is simply asked again', async () => {
  const s = setup({ gm: true, answer: { ok: false, code: 'timeout' } });
  await s.casting.request({ ability: 'zap', caster: 'me', aim: {}, dry: true });
  assert.deepEqual(s.toasts, ['Сервер не ответил']);
  assert.equal('rid' in s.sent[0][1], false);
});

test('a cast the sheet cannot pay for is told in the server\'s own words', async () => {
  const msg = 'Не хватает: «Фокус» 0, нужно 1. Счётчик меняют на листе персонажа, в «Ресурсах»';
  const s = setup({ answer: { ok: false, code: 'counter', msg } });
  await s.casting.request({ ability: 'zap', caster: 'me', aim: {} });
  assert.deepEqual(s.toasts, [msg]);
});

test('the GM stops casts through a request', async () => {
  const s = setup({ gm: true, answer: { ok: true } });
  s.casting.stop(null);
  s.casting.stop('a');
  await tick();
  assert.deepEqual(s.sent, [['cast:stop', { id: null }, undefined], ['cast:stop', { id: 'a' }, undefined]]);
});

test('a GM page says when a cast is beyond the range or hidden from players', async () => {
  const s = setup({ gm: true });
  s.sync();
  s.handlers.get('cast')(event('a', { ability: 'zap', audience: 'gm', over: 10, range: 30, hidden: [] }));
  s.handlers.get('cast')(event('b', { ability: 'zap', audience: 'all', over: null, hidden: [] }));
  await tick();
  assert.equal(s.toasts.length, 1);
  assert.match(s.toasts[0], /вне дальности на 3,3 м \(11 фт\)/, '40 exact feet are 41 to read');
  assert.match(s.toasts[0], /Игроки не видят: фигурка скрыта/);
});

test('a players page plays a cast with a GM part but never toasts it', async () => {
  const s = setup();
  s.sync();
  s.handlers.get('cast')(event('a', { ability: 'zap', audience: 'gm', over: 10, hidden: [] }));
  await tick();
  assert.deepEqual(s.played, [['play', 'a']]);
  assert.deepEqual(s.toasts, []);
});

test('nothing plays and nothing toasts after dispose', async () => {
  const s = setup({ gm: true });
  s.sync();
  s.casting.dispose();
  s.handlers.get('cast')(event('a', { ability: 'zap', audience: 'gm', over: 10, hidden: [] }));
  s.casting.snapshot([event('b')]);
  await tick();
  assert.deepEqual(s.played, []);
  assert.deepEqual(s.toasts, []);
});
