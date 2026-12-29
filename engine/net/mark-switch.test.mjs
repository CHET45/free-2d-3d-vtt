// The common mark switch with `toolsFirst` (the 2D client): Alt+click is a mark only while no other tool is on.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInputCore } from '../input-core.ts';
import { markSwitch } from './mark-switch.ts';

const ptr = (x, y, over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });

function stage(opts) {
  const input = createInputCore();
  const sent = [];
  const marker = markSwitch(input, (x, y) => [x, 0, y], (p) => sent.push(p), () => true, opts);
  const click = (x, y, over = {}) => {
    input.down(ptr(x, y, over));
    input.up(ptr(x, y, { ...over, buttons: 0, t: 10 }));
  };
  return { input, sent, marker, click };
}

test('toolsFirst: Alt+click with no tool on is still a mark', () => {
  const { input, sent, click } = stage({ toolsFirst: true });
  click(3, 4, { alt: true });
  assert.deepEqual(sent, [[3, 0, 4]]);
  assert.equal(input.mode(), null);
});

test('toolsFirst: Alt+click inside the ruler or placing is that tool\'s point, no mark', () => {
  for (const id of ['ruler', 'place-token', 'fog']) {
    const { input, sent, click } = stage({ toolsFirst: true });
    const got = [];
    input.enter({ id, click: (p) => (got.push([p.x, p.y, p.alt]), true) });
    click(3, 4, { alt: true });
    assert.deepEqual(sent, [], id);
    assert.deepEqual(got, [[3, 4, true]], id);
    assert.equal(input.mode(), id);
  }
});

test('toolsFirst: an Alt drag of a figurine is the drag, never a mark', () => {
  const { input, sent } = stage({ toolsFirst: true });
  const ends = [];
  input.layer({ down: () => ({ move() {}, end: (_p, how) => ends.push(how) }) }, 10);
  input.down(ptr(3, 4, { alt: true }));
  input.move(ptr(40, 4, { alt: true }));
  input.frame();
  input.up(ptr(40, 4, { alt: true, buttons: 0, t: 10 }));
  assert.deepEqual(ends, ['drop']);
  assert.deepEqual(sent, []);
});

test('a mark put at once needs no tool, and none goes without a link', () => {
  const { input, sent, marker } = stage();
  marker.put(marker.pick(3, 4));
  assert.deepEqual(sent, [[3, 0, 4]]);
  assert.equal(input.mode(), null);
  const lost = markSwitch(createInputCore(), () => null, (p) => sent.push(p), () => false);
  lost.put([1, 0, 1]);
  assert.equal(lost.allowed(), false);
  assert.equal(sent.length, 1);
});

test('toolsFirst: the armed mark tool still marks every click', () => {
  const { input, sent, marker, click } = stage({ toolsFirst: true });
  marker.setArmed(true);
  click(1, 2);
  click(5, 6, { alt: true });
  assert.deepEqual(sent, [[1, 0, 2], [5, 0, 6]]);
  assert.equal(input.mode(), 'mark');
});

test('without toolsFirst (3D) Alt+click marks over another tool as before', () => {
  const { input, sent, click } = stage();
  input.enter({ id: 'ruler', click: () => true });
  click(3, 4, { alt: true });
  assert.deepEqual(sent, [[3, 0, 4]]);
  assert.equal(input.mode(), 'ruler');
});
