// A change of scene while it is being made ready: what the GM is told, and how he takes it back.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SceneGoing } from '../shared/protocol.ts';
import { sceneGoing } from './scene-going.ts';

function setup() {
  let now = 1000;
  const told: Array<SceneGoing | null> = [];
  return { told, going: sceneGoing({ now: () => now, tell: (g) => void told.push(g) }), pass: (ms: number) => void (now += ms) };
}

test('each step is told with the time since the press; whoever comes in the middle is told the same', () => {
  const { told, going, pass } = setup();
  assert.equal(going.now(), null);
  const trip = going.begin('port', 'Порт');
  pass(400);
  trip.page(1, 2);
  pass(60_000);
  trip.page(2, 2);
  pass(5000);
  assert.deepEqual(going.now(), { to: 'port', title: 'Порт', step: 'build', page: 2, of: 2, ms: 65_400 });
  assert.equal(trip.start(), true);
  assert.deepEqual(told, [
    { to: 'port', title: 'Порт', step: 'check', ms: 0 },
    { to: 'port', title: 'Порт', step: 'build', page: 1, of: 2, ms: 400 },
    { to: 'port', title: 'Порт', step: 'build', page: 2, of: 2, ms: 60_400 },
    { to: 'port', title: 'Порт', step: 'start', ms: 65_400 },
  ]);
});

test('the GM stays: whoever builds hears of it, nothing more is told, and the next change begins anew', () => {
  const { told, going } = setup();
  assert.equal(going.stay(), false, 'nothing to take back');
  const trip = going.begin('port', 'Порт');
  let heard = 0;
  trip.signal.addEventListener('abort', () => heard++);
  assert.equal(going.stay(), true);
  assert.equal(going.stay(), false, 'twice');
  assert.deepEqual([heard, told.at(-1), going.now()], [1, null, null]);
  trip.page(2, 2);
  assert.equal(trip.start(), false);
  trip.end();
  assert.equal(told.at(-1), null);
  const next = going.begin('inn', 'Трактир');
  assert.equal(next.signal.aborted, false);
  trip.end();
  assert.equal(going.now()?.to, 'inn', 'the end of the one before is not the end of this one');
});

test('a second change gives the first one up', () => {
  const { told, going } = setup();
  const first = going.begin('port', 'Порт');
  const second = going.begin('inn', 'Трактир');
  assert.deepEqual([first.signal.aborted, second.signal.aborted, first.start()], [true, false, false]);
  first.page(1, 2);
  assert.deepEqual([going.now()?.to, told.map((g) => g?.to)], ['inn', ['port', 'inn']]);
});

test('once the table leaves it is too late to stay; a change that failed is over', () => {
  const { told, going } = setup();
  const trip = going.begin('port', 'Порт');
  trip.start();
  assert.equal(going.stay(), false);
  assert.equal(trip.signal.aborted, false);
  const { told: more, going: other } = setup();
  other.begin('port', 'Порт').end();
  assert.deepEqual([more.at(-1), other.now()], [null, null]);
  assert.equal(told.at(-1)?.step, 'start');
});
