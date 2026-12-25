// The drag of the selected object on the real arbiter core: one patch on drop, none on cancel, a zone by its
// footprint and by its chip, and the call that lets the rubble on it settle.

import { dom } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { createInputCore } from '../../input-core.ts';

// The settling belongs to stage F; here only the call and what it is given are seen
const SETTLE = 'export const settleLoose = (_t, _l, near) => { (globalThis.settled ??= []).push(near); return Promise.resolve(); };';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/break.ts')) {
      return { url: `data:text/javascript,${encodeURIComponent(SETTLE)}`, format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { startMoving } = await import('./move.ts');

const ptr = (x, y, over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
const key = (code) => ({ code, key: code, shift: false, repeat: false });
const flush = () => new Promise((r) => setTimeout(r, 0));

const LOOK = { body: 'flat', pattern: 'sigil', fill: 0.25, edge: 0.9, motion: 'spin' };
const record = (id, body, over = {}) => ({
  view: 'gm', rev: 1, id, body, tpl: null, base: null, name: id, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false,
  gone: false, solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null,
  by: '', ability: null, cast: null, since: 0, wear: 0, ...over,
});
const CRATE = record('crate', { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#a07a4a' }] } }, { p: [10, 0, 10] });
const POOL = record('pool', { kind: 'zone', area: { shape: 'circle', r: 2 }, h: 0, look: LOOK, color: '#7030c0' }, { p: [30, 0, 30], solid: false });

/** A screen point is the world point [x, 0, y]; the crate is hit within 1 m of its middle. */
function stage(o = {}) {
  globalThis.settled = [];
  const input = createInputCore();
  const labels = document.createElement('div');
  document.body.appendChild(labels);
  const app = { sent: [], toasts: [], ghosts: [], selected: o.selected ?? null, answer: o.answer ?? null };
  const objects = new Map([[CRATE.id, CRATE], [POOL.id, POOL]]);
  const ctx = {
    input,
    scene: new THREE.Scene(),
    ui: { hud: labels, labelLayer: labels, flashHint() {} },
    markDirty() {}, markShadows() {}, redraw() {},
    pickGround: (x, y) => new THREE.Vector3(x, 0, y),
  };
  const store = {
    object: (id) => objects.get(id),
    async objectSet(op) {
      app.sent.push(op);
      return app.answer ?? { ok: true, ids: [op.id] };
    },
  };
  const layer = {
    selected: () => app.selected,
    pick(x, y) {
      const hit = Math.hypot(x - CRATE.p[0], y - CRATE.p[2]) < 1;
      return hit ? { id: CRATE.id, point: new THREE.Vector3(x, 0.5, y), normal: new THREE.Vector3(0, 1, 0) } : null;
    },
    boxOf: (id) => new THREE.Box3(new THREE.Vector3(...objects.get(id).p), new THREE.Vector3(...objects.get(id).p).addScalar(1)),
    ghost(body) {
      const object = new THREE.Group();
      const g = { body, object, disposed: false };
      app.ghosts.push(g);
      return { object, dispose: () => (g.disposed = true) };
    },
  };
  const table = { ctx, store, toast: (t) => app.toasts.push(t) };
  const handle = startMoving(table, layer);
  const drag = (from, to, how = 'drop') => {
    const taken = input.down(ptr(from[0], from[1]));
    input.move(ptr(to[0], to[1]));
    input.frame();
    if (how === 'escape') input.key(key('Escape'));
    if (how === 'cancel') input.cancel(1);
    else input.up(ptr(to[0], to[1], { buttons: 0, t: 10 }));
    return taken;
  };
  const chip = (id) => {
    const el = document.createElement('div');
    el.className = 'obj-chip';
    el.setAttribute('data-id', id);
    labels.appendChild(el);
    return el;
  };
  return { input, app, ctx, layer, handle, drag, chip, labels };
}

const patches = (app) => app.sent.filter((op) => op.kind === 'patch');
const live = (app) => app.ghosts.filter((g) => !g.disposed);
const pointer = (type, x, y, over = {}) => new Event(type, { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 7, ...over });

beforeEach(() => dom.reset());

test('a drag of the selected object sends one patch of its place on drop, the way it was pulled', async () => {
  const s = stage({ selected: 'crate' });
  assert.equal(s.drag([10, 10], [16, 2]), 'take');
  await flush();
  assert.deepEqual(patches(s.app), [{ kind: 'patch', id: 'crate', set: { p: [16, 0, 2] } }]);
  assert.equal(live(s.app).length, 0);
});

test('after a move was answered ok the rubble near the old box may settle', async () => {
  const s = stage({ selected: 'crate' });
  s.drag([10, 10], [16, 2]);
  await flush();
  assert.equal(globalThis.settled.length, 1);
  assert.deepEqual(globalThis.settled[0].map((b) => b.min.toArray()), [[10, 0, 10]]);
});

test('a refused move is told and lets nothing settle', async () => {
  const s = stage({ selected: 'crate', answer: { ok: false, code: 'not-found' } });
  s.drag([10, 10], [16, 2]);
  await flush();
  assert.deepEqual(s.app.toasts, ['Этого объекта уже нет']);
  assert.equal(globalThis.settled.length, 0);
});

test('a ghost of the object follows the pointer while it is dragged', () => {
  const s = stage({ selected: 'crate' });
  s.input.down(ptr(10, 10));
  s.input.move(ptr(16, 18));
  s.input.frame();
  const g = live(s.app);
  assert.equal(g.length, 1);
  assert.equal(g[0].object.parent, s.ctx.scene);
  assert.deepEqual(g[0].object.position.toArray(), [16, 0, 18]);
});

test('a cancelled drag sends nothing and leaves no ghost', async () => {
  const s = stage({ selected: 'crate' });
  s.drag([10, 10], [16, 2], 'cancel');
  await flush();
  assert.equal(patches(s.app).length, 0);
  assert.equal(live(s.app).length, 0);
});

test('Escape puts it back: no patch on the release that follows', async () => {
  const s = stage({ selected: 'crate' });
  s.drag([10, 10], [16, 2], 'escape');
  await flush();
  assert.equal(patches(s.app).length, 0);
  assert.equal(live(s.app).length, 0);
});

test('nothing is dragged when it is not selected, or when the press misses it', async () => {
  const none = stage();
  assert.equal(none.drag([10, 10], [16, 2]), 'pass');
  const other = stage({ selected: 'crate' });
  assert.equal(other.drag([3, 3], [16, 2]), 'pass');
  await flush();
  assert.equal(patches(none.app).length + patches(other.app).length, 0);
});

test('a selected zone is dragged from a ground point inside its footprint', async () => {
  const s = stage({ selected: 'pool' });
  assert.equal(s.drag([31, 30], [41, 35]), 'take');
  await flush();
  assert.deepEqual(patches(s.app), [{ kind: 'patch', id: 'pool', set: { p: [40, 0, 35] } }]);
});

test('a selected zone is not dragged from a ground point outside its footprint', async () => {
  const s = stage({ selected: 'pool' });
  assert.equal(s.drag([33, 30], [41, 35]), 'pass');
  await flush();
  assert.equal(patches(s.app).length, 0);
});

test('an object in front of a selected zone still receives the click', () => {
  const s = stage({ selected: 'pool' });
  s.layer.pick = (x, y) => ({
    id: 'crate', point: new THREE.Vector3(x, 0.5, y), normal: new THREE.Vector3(0, 1, 0),
  });
  s.input.layer({ click(p) { s.app.selected = s.layer.pick(p.x, p.y).id; } }, 90);

  assert.equal(s.input.down(ptr(31, 30)), 'pass');
  s.input.up(ptr(31, 30, { buttons: 0, t: 10 }));
  assert.equal(s.app.selected, 'crate');
  assert.equal(s.app.ghosts.length, 0);
  assert.deepEqual(patches(s.app), []);
});

test('a selected zone is dragged by its chip, its middle following the pointer', async () => {
  const s = stage({ selected: 'pool' });
  const chip = s.chip('pool');
  chip.dispatchEvent(pointer('pointerdown', 500, 500));
  document.dispatchEvent(pointer('pointermove', 20, 25));
  assert.deepEqual(live(s.app)[0].object.position.toArray(), [20, 0, 25]);
  document.dispatchEvent(pointer('pointerup', 22, 26));
  await flush();
  assert.deepEqual(patches(s.app), [{ kind: 'patch', id: 'pool', set: { p: [22, 0, 26] } }]);
  assert.equal(globalThis.settled.length, 1);
});

test('a tap on the chip moves nothing; the chip of a zone that is not selected starts no drag', async () => {
  const s = stage({ selected: 'pool' });
  const chip = s.chip('pool');
  chip.dispatchEvent(pointer('pointerdown', 500, 500));
  document.dispatchEvent(pointer('pointerup', 501, 501));
  const other = s.chip('crate');
  other.dispatchEvent(pointer('pointerdown', 500, 500));
  document.dispatchEvent(pointer('pointermove', 20, 25));
  document.dispatchEvent(pointer('pointerup', 20, 25));
  await flush();
  assert.equal(patches(s.app).length, 0);
  assert.equal(s.app.ghosts.length, 0);
});

test('Escape during a drag by the chip puts the zone back', async () => {
  const s = stage({ selected: 'pool' });
  s.chip('pool').dispatchEvent(pointer('pointerdown', 500, 500));
  document.dispatchEvent(pointer('pointermove', 20, 25));
  assert.equal(s.input.key(key('Escape')), true);
  document.dispatchEvent(pointer('pointerup', 20, 25));
  await flush();
  assert.equal(patches(s.app).length, 0);
  assert.equal(live(s.app).length, 0);
});

test('after dispose nothing is dragged', async () => {
  const s = stage({ selected: 'crate' });
  s.handle.dispose();
  assert.equal(s.drag([10, 10], [16, 2]), 'pass');
  s.app.selected = 'pool';
  s.chip('pool').dispatchEvent(pointer('pointerdown', 500, 500));
  document.dispatchEvent(pointer('pointermove', 20, 25));
  document.dispatchEvent(pointer('pointerup', 20, 25));
  await flush();
  assert.equal(patches(s.app).length, 0);
});
