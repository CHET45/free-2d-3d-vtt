// engine/net/scene-follow.test.mjs
// The page follows the served scene: no requests from a hidden tab, one at a time, a hung one given up.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createSceneCheck, createScenePoll } from './scene-follow.ts';

function setup(answer, scene = { id: 'example' }, held = undefined) {
  const s = { hidden: false, asks: 0, reloads: 0, signals: [], stays: [] };
  const check = createSceneCheck({
    scene,
    ask: (signal) => {
      s.asks++;
      s.signals.push(signal);
      return answer(signal);
    },
    hidden: () => s.hidden,
    held,
    reload: () => s.reloads++,
    stay: (served) => s.stays.push(served),
    timeoutMs: 20,
  });
  return { s, check };
}

test('another scene served reloads the page once; the same one does nothing', async () => {
  let id = 'example';
  const { s, check } = setup(async () => ({ id }));
  await check();
  assert.equal(s.reloads, 0);
  id = 'harbour';
  await check();
  await check();
  assert.equal(s.reloads, 1);
  assert.equal(s.asks, 2, 'no more requests once reloading');
});

test('an edited map of the same 2D scene reloads the page; the same rev, or an answer without one, does not', async () => {
  let answer = { id: 'inn', rev: 'a1' };
  const { s, check } = setup(async () => answer, { id: 'inn', rev: 'a1' });
  await check();
  answer = { id: 'inn' };
  await check();
  answer = undefined;
  await check();
  assert.equal(s.reloads, 0);
  answer = { id: 'inn', rev: 'b2' };
  await check();
  assert.equal(s.reloads, 1);
});

test('another campaign on the same scene, opened from an archive, reloads the page; it stays when the table never opened one', async () => {
  let answer = { id: 'inn', rev: 'a1', campaign: '' };
  const { s, check } = setup(async () => answer, { id: 'inn', rev: 'a1' });
  await check();
  await check();
  answer = undefined;
  await check();
  assert.equal(s.reloads, 0);
  answer = { id: 'inn', rev: 'a1', campaign: 'c1' };
  await check();
  assert.equal(s.reloads, 1);
  // a page loaded since is of that campaign
  const next = setup(async () => answer, { id: 'inn', rev: 'a1' });
  await next.check();
  await next.check();
  assert.equal(next.s.reloads, 0);
});

test('a hidden tab asks nothing', async () => {
  const { s, check } = setup(async () => ({ id: 'example' }));
  s.hidden = true;
  await check();
  assert.equal(s.asks, 0);
  s.hidden = false;
  await check();
  assert.equal(s.asks, 1);
});

test('one request at a time, and a hung one is given up so the checks go on', async () => {
  const { s, check } = setup((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
  const first = check();
  await check();
  assert.equal(s.asks, 1, 'the second check waits for the first');
  await first;
  assert.equal(s.signals[0].aborted, true);
  assert.equal(s.asks, 2, 'the one asked for meanwhile follows by itself');
  const second = check();
  assert.equal(s.asks, 3, 'asked again after the time-out');
  await second;
});

test('a check asked for while a request to the server that left hangs finds the new scene at once', async () => {
  let asks = 0;
  const { s, check } = setup((signal) => (++asks > 1 ? Promise.resolve({ id: 'harbour' })
    : new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))));
  const first = check();
  await check();
  await first;
  assert.equal(s.reloads, 1);
});

test('a page that stays hears whether the server answered with its scene; one that reloads hears nothing', async () => {
  let answer = async () => ({ id: 'example' });
  const { s, check } = setup(() => answer());
  await check();
  answer = async () => { throw new Error('no server'); };
  await check();
  answer = async () => undefined;
  await check();
  s.hidden = true;
  await check();
  s.hidden = false;
  answer = async () => ({ id: 'harbour' });
  await check();
  assert.deepEqual([s.stays, s.reloads], [[true, false, false], 1]);
});

test('a page with a map not saved yet is told of an edited one and stays; it still follows the table to another scene', async () => {
  let answer = { id: 'inn', rev: 'b2' };
  const told = [];
  let holds = true;
  const { s, check } = setup(async () => answer, { id: 'inn', rev: 'a1' }, (tag) => (told.push(tag.rev), holds));
  await check();
  assert.deepEqual([told, s.reloads], [['b2'], 0]);
  holds = false;
  await check();
  assert.equal(s.reloads, 1);
  const other = setup(async () => ({ id: 'les', rev: 'c3' }), { id: 'inn', rev: 'a1' }, () => true);
  await other.check();
  assert.equal(other.s.reloads, 1);
});

test('with the link up the page asks rarely, without it often, and at once when it comes back', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let asks = 0;
    const poll = createScenePoll(() => asks++, { linked: 30_000, alone: 2000, moving: 300 });
    mock.timers.tick(2000);
    mock.timers.tick(2000);
    assert.equal(asks, 2, 'before the link');
    poll.linked(true);
    assert.equal(asks, 3);
    for (let i = 0; i < 14; i++) mock.timers.tick(2000);
    assert.equal(asks, 3);
    mock.timers.tick(2000);
    assert.equal(asks, 4);
    // the server restarts on another scene
    poll.linked(false);
    mock.timers.tick(2000);
    assert.equal(asks, 5);
    poll.linked(true);
    assert.equal(asks, 6);
    poll.stop();
    mock.timers.tick(60_000);
    assert.equal(asks, 6);
  } finally {
    mock.timers.reset();
  }
});

test('while the table moves to another scene the page asks several times a second, and as before when it is not so', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let asks = 0;
    let moving = false;
    const poll = createScenePoll(() => asks++, { linked: 30_000, alone: 2000, moving: 300 }, () => moving);
    poll.linked(true);
    moving = true;
    mock.timers.tick(1000);
    assert.equal(asks, 1, 'the server that leaves is still there');
    poll.linked(false);
    for (let i = 0; i < 3; i++) mock.timers.tick(300);
    assert.equal(asks, 4);
    // nobody came for too long: the curtain is gone, the link is lost like any other
    moving = false;
    mock.timers.tick(300);
    assert.equal(asks, 5);
    mock.timers.tick(1900);
    assert.equal(asks, 5);
    mock.timers.tick(100);
    assert.equal(asks, 6);
    poll.stop();
  } finally {
    mock.timers.reset();
  }
});
