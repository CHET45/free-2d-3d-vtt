// The line for the player who got a thing: who gave it, what it is, and nothing about what his page does not hold.

import { dom } from './fake-html.mjs';
import { card, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('a thing put into my hand: who gave it and what; without a giver my hand alone; of a thing not held, nothing', () => {
  dom.reset();
  const b = tableBench();
  b.connect(snapshot({ chars: [card('mirra', 'Мирра'), sheet('yuli', 'Юлий')], tokens: [token('m1', 'mirra'), token('t1', 'yuli')] }));
  const thing = {
    view: 'public', rev: 1, id: 'o1', name: 'Факел', p: [0, 0, 0], ry: 0, note: '', wear: null, wreck: null,
    body: { kind: 'shape', shape: { kind: 'parts', parts: [] } }, carrier: { kind: 'token', id: 't1' },
  };
  b.socket.fire('delta', { objects: [thing] });
  b.socket.fire('object:given', { id: 'o1', to: 't1', from: 'm1' });
  assert.equal(b.toasts.at(-1), 'Мирра передаёт вам: Факел');
  b.socket.fire('object:given', { id: 'o1', to: 't1' });
  assert.equal(b.toasts.at(-1), 'У вас в руке: Факел');
  b.socket.fire('object:given', { id: 'o1', to: 't1', from: 'gone' });
  assert.equal(b.toasts.at(-1), 'У вас в руке: Факел');
  const n = b.toasts.length;
  b.socket.fire('object:given', { id: 'none', to: 't1', from: 'm1' });
  assert.equal(b.toasts.length, n);
});

test('a thing thrown into my hand is told of when it has landed there, and not when it went elsewhere meanwhile', async () => {
  dom.reset();
  const b = tableBench();
  b.connect(snapshot({ chars: [card('mirra', 'Мирра'), sheet('yuli', 'Юлий')], tokens: [token('m1', 'mirra'), token('t1', 'yuli')] }));
  const pose = { p: [0, 0, 0], ry: 0 };
  const thrown = (id, to) => ({
    view: 'public', rev: 1, id, name: 'Факел', p: [0, 0, 0], ry: 0, note: '', wear: null, wreck: null,
    body: { kind: 'shape', shape: { kind: 'parts', parts: [] } }, carrier: { kind: 'token', id: to }, motion: { from: pose, to: pose, t0: Date.now(), dur: 60, curve: 'arc' },
  });
  b.socket.fire('delta', { objects: [thrown('o1', 't1'), thrown('o2', 'm1')] });
  const n = b.toasts.length;
  b.socket.fire('object:given', { id: 'o1', to: 't1', from: 'm1' });
  b.socket.fire('object:given', { id: 'o2', to: 't1', from: 'm1' });
  assert.equal(b.toasts.length, n, 'it is in the air');
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(b.toasts.slice(n), ['Мирра передаёт вам: Факел']);
});
