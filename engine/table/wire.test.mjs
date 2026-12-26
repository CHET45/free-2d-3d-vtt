// The wire over a stand-in for the Socket.IO client: it records what goes out and lets the test answer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { socketWire } from './wire.ts';

function fakeSocket({ connected = true } = {}) {
  const handlers = new Map();
  const out = [];
  const socket = {
    connected,
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
      return socket;
    },
    timeout(ms) {
      return { emit: (event, ...args) => out.push({ event, args, ms }) };
    },
    get volatile() {
      return { emit: (event, ...args) => out.push({ event, args, volatile: true }) };
    },
  };
  const fire = (event, ...args) => (handlers.get(event) ?? []).forEach((fn) => fn(...args));
  /** Socket.IO calls the callback of a timed emit with an error first. */
  const answer = (i, err, res) => out[i].args.at(-1)(err, res);
  return { socket, out, fire, answer };
}

test('a request while disconnected answers offline and sends nothing', async () => {
  const { socket, out } = fakeSocket({ connected: false });
  const wire = socketWire(socket);
  assert.equal(wire.connected(), false);
  assert.deepEqual(await wire.request('char:claim', { id: 'yuli' }), { ok: false, code: 'offline' });
  assert.deepEqual(out, []);
});

test('a request goes out with a 5 s timeout unless told otherwise, and resolves with the ack', async () => {
  const { socket, out, answer } = fakeSocket();
  const wire = socketWire(socket);
  const first = wire.request('token:add', { char: 'yuli', at: [[0, 0, 0]] });
  const second = wire.request('cast', { ability: 'punch' }, 1500);
  assert.deepEqual(out.map((o) => [o.event, o.args[0], o.ms]), [
    ['token:add', { char: 'yuli', at: [[0, 0, 0]] }, 5000],
    ['cast', { ability: 'punch' }, 1500],
  ]);
  answer(0, null, { ok: true, ids: ['t1'] });
  answer(1, null, { ok: false, code: 'not-found', msg: 'нет' });
  assert.deepEqual(await first, { ok: true, ids: ['t1'] });
  assert.deepEqual(await second, { ok: false, code: 'not-found', msg: 'нет' });
});

test('no ack in time, or a link that drops first, is a timeout', async () => {
  const { socket, answer } = fakeSocket();
  const wire = socketWire(socket);
  const late = wire.request('char:patch', { id: 'yuli', set: {} });
  const cut = wire.request('char:patch', { id: 'yuli', set: {} });
  answer(0, new Error('operation has timed out'));
  answer(1, new Error('socket has been disconnected'));
  assert.deepEqual(await late, { ok: false, code: 'timeout' });
  assert.deepEqual(await cut, { ok: false, code: 'timeout' });
});

test('who asks to hear a late ack gets it after the timeout; one in time, or a link that dropped, tells nothing more', async () => {
  const { socket, out, answer } = fakeSocket();
  const wire = socketWire(socket);
  const heard = [];
  const ask = (ms) => wire.request('cast', { ability: 'punch' }, ms, (res) => heard.push(res));
  const [slow, cut, quick] = [ask(1), ask(1), ask(60_000)];
  assert.ok(out[0].ms > 1000, 'the socket itself waits longer');
  assert.deepEqual([await slow, await cut], Array(2).fill({ ok: false, code: 'timeout' }));
  answer(0, null, { ok: true, id: 'c1' });
  answer(1, new Error('socket has been disconnected'));
  answer(2, null, { ok: true, id: 'c2' });
  assert.deepEqual(await quick, { ok: true, id: 'c2' });
  assert.deepEqual(heard, [{ ok: true, id: 'c1' }]);
});

test('an answer that is not an ack is a server error, never a success', async () => {
  const { socket, answer } = fakeSocket();
  const wire = socketWire(socket);
  const answers = [undefined, null, 'ok', 7, {}, { ok: 'yes' }];
  const pending = answers.map(() => wire.request('char:release', { id: 'yuli' }));
  answers.forEach((res, i) => answer(i, null, res));
  for (const p of pending) assert.deepEqual(await p, { ok: false, code: 'internal' });
});

test('a request never throws, even when the socket refuses the event', async () => {
  const { socket } = fakeSocket();
  socket.timeout = () => ({
    emit: () => {
      throw new Error('"disconnect" is a reserved event name');
    },
  });
  assert.deepEqual(await socketWire(socket).request('disconnect', {}), { ok: false, code: 'internal' });
});

test('volatile goes out only while connected', () => {
  const { socket, out } = fakeSocket();
  const wire = socketWire(socket);
  wire.volatile('token:move', { id: 't1', p: [1, 0, 1], ry: 0, final: false });
  socket.connected = false;
  wire.volatile('token:move', { id: 't1', p: [2, 0, 2], ry: 0, final: false });
  assert.deepEqual(out, [{ event: 'token:move', args: [{ id: 't1', p: [1, 0, 1], ry: 0, final: false }], volatile: true }]);
});

test('server events and the link reach their listeners', () => {
  const { socket, fire } = fakeSocket();
  const wire = socketWire(socket);
  const seen = [];
  wire.on('delta', (d) => seen.push(['delta', d]));
  wire.onLink((online) => seen.push(['link', online]));
  fire('connect');
  fire('delta', { chars: [] });
  fire('disconnect', 'transport close');
  assert.deepEqual(seen, [['link', true], ['delta', { chars: [] }], ['link', false]]);
});

test('every request and volatile write carries the world epoch of the latest snapshot', async () => {
  const { socket, out, fire } = fakeSocket();
  const wire = socketWire(socket);
  wire.request('token:move', { id: 't1' });
  fire('snapshot', { worldEpoch: 'e1' });
  wire.request('token:move', { id: 't1' });
  wire.volatile('token:move', { id: 't1' });
  fire('snapshot', { worldEpoch: 'e2' });
  wire.request('roll', { dice: 'd20' });
  wire.request('char:claim', 'not-an-object');
  assert.deepEqual(out.map((o) => o.args[0]), [
    { id: 't1' },
    { id: 't1', worldEpoch: 'e1' },
    { id: 't1', worldEpoch: 'e1' },
    { dice: 'd20', worldEpoch: 'e2' },
    'not-an-object',
  ]);
});
