// The socket side of a cast: a cast plays once the clock is measured, a snapshot syncs the running set, a stop
// reaches the runtime, a request waits 1500 ms and a refusal becomes one Russian toast. Wire, runtime and clock
// are stand-ins.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachCasting } from './casts.ts';

function setup({ gm = false, answer = { ok: true, id: 'c1', at: 5, audience: 'all' } } = {}) {
  const handlers = new Map();
  const sent = [];
  const played = [];
  const toasts = [];
  let synced;
  const whenSynced = new Promise((r) => (synced = r));
  const wire = {
    connected: () => true,
    on: (event, fn) => handlers.set(event, fn),
    onLink: () => {},
    request: async (event, req, ms) => {
      sent.push([event, req, ms]);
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
  const casting = attachCasting({ wire, fx, clock, toast: (t) => toasts.push(t), gm });
  return { casting, handlers, sent, played, toasts, sync: () => synced() };
}

const tick = () => new Promise((r) => setImmediate(r));
const event = (id, gm) => ({ id, name: 'Синий', gm });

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
  assert.deepEqual(s.sent, [['cast', req, 1500]]);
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
    timeout: 'Сервер не ответил',
    offline: 'Нет связи с сервером',
  };
  for (const [code, text] of Object.entries(texts)) {
    const s = setup({ answer: { ok: false, code } });
    const res = await s.casting.request({ ability: 'zap', caster: 'me', aim: {} });
    assert.equal(res.code, code);
    assert.deepEqual(s.toasts, [text]);
  }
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
