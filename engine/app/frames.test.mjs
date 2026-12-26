// The animation frames of a 3D page: none while the scene is not seen, and what an error of the engine does.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const { runFrames } = await import('./frames.ts');

function setup() {
  const s = { hidden: false, broken: false, drawn: 0, told: 0, notes: [] };
  let tick;
  runFrames({ setAnimationLoop: (fn) => (tick = fn) }, {
    hidden: () => s.hidden,
    loading: () => false,
    redraw() {},
    frame() {
      if (s.broken) throw new Error('the engine');
      s.drawn++;
      return true;
    },
    told: () => s.told++,
    note: (text) => s.notes.push(text),
  });
  let time = 0;
  return { s, frames: (n) => { for (let i = 0; i < n; i++) tick((time += 16)); } };
}

test('behind the curtain between two scenes nothing is drawn, and the frames go on after it', () => {
  const { s, frames } = setup();
  frames(2);
  s.hidden = true;
  frames(5);
  assert.deepEqual([s.drawn, s.told], [2, 2]);
  s.hidden = false;
  frames(1);
  assert.deepEqual([s.drawn, s.told], [3, 3]);
});

test('three frames in a row lost to an error are told once on the page', () => {
  const said = mock.method(console, 'error', () => {});
  const { s, frames } = setup();
  s.broken = true;
  frames(2);
  s.broken = false;
  frames(1);
  assert.deepEqual(s.notes, [], 'one that passes is not');
  s.broken = true;
  frames(5);
  assert.equal(s.notes.length, 1);
  assert.equal(said.mock.callCount(), 5);
  said.mock.restore();
});
