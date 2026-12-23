import { dom } from '../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInputCore } from '../../input-core.ts';
const { setHandPicker, startPlayerHand } = await import('./hand.ts');

/** The picker a 3D page sets: the ground under the point and the scene's landing rule. */
const picker = { token: () => null, ground: (x, y) => [x, -6, y], landing: (_id, p) => [p[0], 0, p[2]] };

test('player place and throw aim use the public scene landing rule and Escape changes nothing', async () => {
  dom.reset();
  const input = createInputCore(), sent = [];
  const table = { ctx: { input }, store: { objectSet: async (op) => (sent.push(op), { ok: true }) }, toast() {} };
  setHandPicker(table, picker);
  const p = { id: 1, x: 3, y: 4, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  for (const how of ['place', 'throw']) {
    startPlayerHand(table, 'core', how);
    input.down(p); input.up({ ...p, buttons: 0, t: 10 });
    await Promise.resolve();
  }
  assert.deepEqual(sent, [{ kind: 'place', id: 'core', at: [3, 0, 4] }, { kind: 'throw', id: 'core', at: [3, 0, 4] }]);
  startPlayerHand(table, 'core', 'throw');
  input.key({ code: 'Escape', key: 'Escape', shift: false, repeat: false });
  assert.equal(sent.length, 2);
});

test('a move by a player of a thing not taken in hand goes by a timed move that keeps the way it faces', async () => {
  dom.reset();
  const input = createInputCore(), sent = [];
  const table = { ctx: { input }, store: { objectSet: async (op) => (sent.push(op), { ok: true }), object: () => ({ view: 'public', ry: 1.5 }) }, toast() {} };
  setHandPicker(table, picker);
  const p = { id: 1, x: 3, y: 4, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  startPlayerHand(table, 'cart', 'move');
  input.down(p); input.up({ ...p, buttons: 0, t: 10 });
  await Promise.resolve();
  assert.deepEqual(sent, [{ kind: 'move', id: 'cart', to: { p: [3, 0, 4], ry: 1.5 } }]);
});

test('a throw at a figurine goes into its hand; without a picker the page says so and aims at nothing', async () => {
  dom.reset();
  const input = createInputCore(), sent = [], toasts = [];
  const table = { ctx: { input }, store: { objectSet: async (op) => (sent.push(op), { ok: true }) }, toast: (t) => toasts.push(t) };
  startPlayerHand(table, 'core', 'throw');
  assert.equal(input.mode?.() ?? null, null);
  assert.deepEqual(toasts, ['На этой странице вещь не переставить']);
  setHandPicker(table, { token: () => 'sai', ground: () => null });
  startPlayerHand(table, 'core', 'throw');
  const p = { id: 1, x: 3, y: 4, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  input.down(p); input.up({ ...p, buttons: 0, t: 10 });
  await Promise.resolve();
  assert.deepEqual(sent, [{ kind: 'throw', id: 'core', to: 'sai' }]);
});
