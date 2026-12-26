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

test('put on a figurine the thing goes into that hand, not on the floor under it', async () => {
  dom.reset();
  const input = createInputCore(), sent = [];
  const table = { ctx: { input }, store: { objectSet: async (op) => (sent.push(op), { ok: true }), object: () => undefined }, toast() {} };
  setHandPicker(table, { ...picker, token: () => 'iva' });
  const p = { id: 1, x: 3, y: 4, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  for (const how of ['place', 'move']) {
    startPlayerHand(table, 'torch', how);
    input.down(p); input.up({ ...p, buttons: 0, t: 10 });
    await Promise.resolve();
  }
  assert.deepEqual(sent, [{ kind: 'give', id: 'torch', to: 'iva' }, { kind: 'move', id: 'torch', to: { p: [3, 0, 4], ry: 0 } }]);
});

test('without the right to carry a figurine is not asked for: the thing goes on the floor there; on its own holder it goes down at the feet', async () => {
  dom.reset();
  const input = createInputCore(), sent = [], toasts = [];
  const torch = { view: 'public', p: [2, 1, 2], ry: 0, carrier: { kind: 'token', id: 'iva' } };
  const lying = [];
  const table = {
    ctx: { input }, toast: (s) => toasts.push(s),
    store: { objectSet: async (op) => (sent.push(op), { ok: true }), object: () => torch, objects: () => [torch, ...lying], token: () => ({ p: [2, 0, 4] }), charOf: () => ({ look: { scale: 1 } }) },
  };
  setHandPicker(table, { ...picker, token: () => 'iva' });
  const p = { id: 1, x: 3, y: 4, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  const press = async () => { input.down(p); input.up({ ...p, buttons: 0, t: 10 }); await Promise.resolve(); };
  startPlayerHand(table, 'torch', 'place', false);
  assert.doesNotMatch(toasts[0], /фигурк/);
  await press();
  startPlayerHand(table, 'torch', 'place');
  await press();
  assert.deepEqual(sent, [{ kind: 'place', id: 'torch', at: [3, 0, 4] }, { kind: 'place', id: 'torch', at: [2.9, 0, 4], feet: true }]);
  setHandPicker(table, { ...picker, token: () => 'iva', open: (_from, to) => to[0] < 2.5 });
  startPlayerHand(table, 'torch', 'place');
  await press();
  assert.deepEqual(sent.at(-1).at, [2, 0, 4.9], 'the next side round him this page knows free');
  setHandPicker(table, { ...picker, token: () => 'iva', open: () => false });
  startPlayerHand(table, 'torch', 'place');
  await press();
  assert.deepEqual(sent.at(-1).at, [2, 0, 4], 'none: under him');
  setHandPicker(table, { ...picker, token: () => 'iva' });
  lying.push({ id: 'rope', view: 'public', p: [2.95, 0, 4.1], wreck: null, body: { kind: 'shape' } });
  startPlayerHand(table, 'torch', 'place');
  await press();
  assert.notDeepEqual(sent.at(-1).at, [2.9, 0, 4], 'not onto what lies there');
});

test('with the right to carry alone the page shows how far the arm gets, and says at once that a spot or a figurine is too far', async () => {
  dom.reset();
  const input = createInputCore(), sent = [], toasts = [], rings = [];
  const at = { iva: [0, 0, 0], near: [0, 0, 3], far: [0, 0, 9] };
  const torch = { view: 'public', p: [0, 1, 0], ry: 0, carrier: { kind: 'token', id: 'iva' } };
  const table = {
    ctx: { input }, toast: (s) => toasts.push(s),
    store: { objectSet: async (op) => (sent.push(op), { ok: true }), object: () => torch, objects: () => [torch], token: (id) => ({ id, p: at[id] }), charOf: () => ({ look: { scale: 1 } }) },
  };
  let on = null;
  setHandPicker(table, { ...picker, token: () => on, ring: (p, r) => (rings.push([p, r]), () => rings.push('off')) });
  const press = async (x, y) => {
    const p = { id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
    input.down(p); input.up({ ...p, buttons: 0, t: 10 });
    await Promise.resolve();
  };
  startPlayerHand(table, 'torch', 'place', true, true);
  assert.deepEqual(rings, [[[0, 0, 0], 3]]);
  await press(3, 4);
  assert.match(toasts.at(-1), /места не дотянуться.*бросьте/);
  on = 'far';
  await press(3, 4);
  assert.match(toasts.at(-1), /фигурки не дотянуться.*бросьте/);
  assert.deepEqual(sent, []);
  assert.notEqual(input.mode(), null, 'the aim stays for a nearer spot');
  on = 'near';
  await press(3, 4);
  assert.deepEqual(sent, [{ kind: 'give', id: 'torch', to: 'near' }]);
  assert.deepEqual(rings.at(-1), 'off');
  on = null;
  startPlayerHand(table, 'torch', 'place', true, true);
  await press(1, 2);
  assert.deepEqual(sent.at(-1), { kind: 'place', id: 'torch', at: [1, 0, 2] });
  // who may move the thing is held to no arm
  startPlayerHand(table, 'torch', 'place', true);
  await press(30, 4);
  assert.deepEqual([sent.at(-1).at, rings.length], [[30, 0, 4], 4]);
});

test('a finger is told to tap and of «Отмена»; the same button once more takes the aim back too', (t) => {
  dom.reset();
  const real = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = real; });
  globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
  const input = createInputCore(), toasts = [];
  const table = { ctx: { input }, store: {}, toast: (s) => toasts.push(s) };
  setHandPicker(table, picker);
  startPlayerHand(table, 'torch', 'place');
  assert.match(toasts[0], /^Коснитесь места или фигурки, .*«Отмена»$/);
  assert.notEqual(input.mode(), null);
  startPlayerHand(table, 'torch', 'place');
  assert.equal(input.mode(), null);
  startPlayerHand(table, 'torch', 'place');
  startPlayerHand(table, 'torch', 'throw');
  assert.notEqual(input.mode(), null, 'another button aims anew');
});
