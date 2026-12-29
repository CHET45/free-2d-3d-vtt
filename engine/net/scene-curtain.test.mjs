// engine/net/scene-curtain.test.mjs
// The curtain between two scenes: only when the server said that it leaves, until the page reloads, the scene before comes
// back, or nobody answers for too long.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCurtain, CURTAIN_MS, curtainStep } from './scene-curtain.ts';

function setup() {
  const s = { now: 0, drawn: [], off: 0, told: [] };
  const c = createCurtain({
    now: () => s.now,
    draw: (title, _what, at) => {
      s.drawn.push(title);
      s.at = at;
      return () => s.off++;
    },
    changed: (up) => s.told.push(up),
  });
  return { s, c };
}

test('a server that stopped or fell draws no curtain', () => {
  const { s, c } = setup();
  c.linked(false);
  c.stayed(false);
  c.linked(true);
  c.stayed(true);
  assert.deepEqual([s.drawn, c.up()], [[], false]);
});

test('the server that leaves still answers with its own scene: the curtain stays until another one does', () => {
  const { s, c } = setup();
  c.raise('Двор');
  c.raise('Двор');
  assert.deepEqual(s.drawn, ['Двор']);
  c.stayed(true);
  c.linked(false);
  c.stayed(true);
  c.stayed(false);
  assert.equal(c.up(), true);
  // the new scene did not start: the old one is back
  c.linked(true);
  c.stayed(true);
  assert.deepEqual([c.up(), s.off, s.told], [false, 1, [true, false]]);
});

test('a page that comes back to another scene is covered at once, and stays so until it loads anew', () => {
  const told = [];
  const s = { now: 0 };
  const c = createCurtain({ now: () => s.now, draw: (_title, _what, at, atOnce) => (told.push([atOnce, at().cut]), () => told.push('off')) });
  c.linked(false);
  c.linked(true);
  c.raise(undefined, undefined, true);
  c.stayed(false);
  assert.deepEqual([told, c.up()], [[[true, true]], true]);
  // the table went back meanwhile: this page is right again
  c.linked(false);
  c.linked(true);
  c.stayed(true);
  assert.deepEqual([told.at(-1), c.up()], ['off', false]);
});

test('the scene behind rests once the curtain has come in, and goes on when it is off', () => {
  const { s, c } = setup();
  assert.equal(c.hides(), false);
  c.raise();
  assert.equal(c.hides(), false, 'it still shows through');
  s.now = 600;
  assert.equal(c.hides(), true);
  c.linked(false);
  c.linked(true);
  c.stayed(true);
  assert.equal(c.hides(), false);
});

test('past its time the curtain goes after a check that found nothing, and falls again at the next switch', () => {
  const { s, c } = setup();
  c.raise();
  c.linked(false);
  s.now = CURTAIN_MS;
  c.stayed(false);
  assert.equal(c.up(), true);
  s.now = CURTAIN_MS + 1;
  assert.equal(c.up(), true, 'a page that slept keeps it till it has asked');
  c.stayed(false);
  assert.equal(c.up(), false);
  c.linked(true);
  c.raise();
  c.stayed(true);
  assert.equal(c.up(), true, 'the loss before counts no more');
});

test('the curtain says what is going on: first the scene before is closed, and the new one starts once the link is cut', () => {
  const { s, c } = setup();
  c.raise('Двор');
  assert.deepEqual(s.at(), { cut: false, ms: 0 });
  s.now = 900;
  c.linked(false);
  s.now = 7300;
  assert.deepEqual(s.at(), { cut: true, ms: 7300 });
  const [saving, starting] = [curtainStep({ cut: false, ms: 300 }), curtainStep({ cut: true, ms: 7300 })];
  assert.match(saving.status, /закрывает прежнюю сцену/);
  assert.match(starting.status, /новая запускается/);
  assert.ok(saving.share > 0 && starting.share > saving.share && starting.share < 1);
  assert.deepEqual([saving.seconds, starting.seconds], [null, 7], 'a short wait is not counted');
  assert.match(curtainStep({ cut: false, ms: 0 }, 'campaign').status, /кампанию/);
  assert.doesNotMatch(curtainStep({ cut: true, ms: 0 }, 'campaign').status, /сцен/);
});
