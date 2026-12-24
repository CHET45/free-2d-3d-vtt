// engine/net/scene-curtain.test.mjs
// The curtain between two scenes: only when the server said that it leaves, until the page reloads, the scene before comes
// back, or nobody answers for too long.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCurtain, CURTAIN_MS } from './scene-curtain.ts';

function setup() {
  const s = { now: 0, drawn: [], off: 0, told: [] };
  const c = createCurtain({
    now: () => s.now,
    draw: (title) => {
      s.drawn.push(title);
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
