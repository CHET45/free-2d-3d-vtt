// The zones of a 2D map against stand-ins of the table: the outline placed and turned, a chip per zone (none for an
// aura) with the rounds of a lasting one, the fade in and out on the server clock, a zone gone.
import { dom } from '../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { createFloors } = await import('../engine/floors/core.ts');
const { attachZones2d, zoneOutline } = await import('./zones.ts');

const look = { body: 'flat', pattern: 'none', fill: 0.5, edge: 0.8, motion: 'none' };

function zone(id, extra = {}) {
  return {
    id, view: 'public', name: 'Туман', s: 1, p: [10, 0, 10], ry: 0, since: 0, wreck: null,
    body: { kind: 'zone', area: { shape: 'circle', r: 2 }, h: 1, look, color: '#6aa0ff' },
    traits: {}, ...extra,
  };
}

function page(objects) {
  let now = 1000;
  const draws = [];
  const frames = [];
  const listeners = [];
  const labelLayer = dom.document.createElement('div');
  const ctx = {
    ui: { labelLayer }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    state: {},
    addDraw: (layer, fn) => (draws.push({ layer, fn }), () => {}),
    addFrame: (tick) => (frames.push(tick), () => frames.splice(frames.indexOf(tick), 1)),
    markDirty() {},
    onToggle: () => () => {},
    input: { mode: () => null, onMode: () => () => {} },
  };
  const store = {
    objects: () => objects,
    me: () => ({ role: 'player', name: 'Аня' }),
    turn: () => ({ round: 3 }),
    phase: () => 'ready',
    on: (topics, fn) => (listeners.push(fn), () => {}),
    objectSet: async () => ({ ok: true }),
  };
  const table = { ctx, store, role: 'player', clock: { now: () => now }, toast() {} };
  const zones = attachZones2d(table);
  const ops = [];
  const g = new Proxy({}, {
    get: (_, k) => (k in g_ ? g_[k] : (...a) => ops.push([k, ...a])),
    set: (_, k, v) => (ops.push([k, v]), true),
  });
  const g_ = {};
  const frame = { view: { x: 0, z: 0, scale: 10 }, screen: { w: 400, h: 400 }, dpr: 1, pad: 0, edge: 0, toScreen: (x, z) => [x * 10, z * 10] };
  const draw = () => {
    ops.length = 0;
    for (const d of draws) d.fn(g, frame);
    return ops;
  };
  return {
    zones, labelLayer, draw, frames, setNow: (t) => (now = t), changed: () => listeners.forEach((fn) => fn()),
    chips: () => [...labelLayer.querySelectorAll('.obj-chip')],
  };
}

test('a zone outline is scaled, turned by its facing and put at its place', () => {
  const pts = zoneOutline({ area: { shape: 'rect', len: 4, w: 2 }, s: 2, p: [10, 0, 20], ry: Math.PI / 2 });
  // turned a quarter: the long side (local z) lies along the map's x
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  assert.ok(Math.abs(Math.max(...xs) - 14) < 1e-9 && Math.abs(Math.min(...xs) - 6) < 1e-9);
  assert.ok(Math.abs(Math.max(...zs) - 22) < 1e-9 && Math.abs(Math.min(...zs) - 18) < 1e-9);
});

test('a lasting zone draws under the figurines with a chip of its rounds; an aura has no chip', () => {
  const p = page([
    zone('z1', { traits: { lasting: { left: 2, of: 3 }, origin: { by: 'Аня' } } }),
    zone('a1', { body: { kind: 'figure' }, traits: { aura: { r: 1, h: 1, look, color: '#ff0' } } }),
  ]);
  const ops = p.draw();
  assert.ok(ops.some(([k]) => k === 'fill'), 'filled');
  assert.ok(ops.some(([k]) => k === 'stroke'), 'edged');
  const chips = p.chips();
  assert.equal(chips.length, 1, 'one chip, the zone’s');
  assert.match(chips[0].textContent, /Туман · ещё 2 р\./);
  assert.equal(chips[0].hidden, false, 'placed in view');
  assert.match(chips[0].style.transform ?? chips[0].style.getPropertyValue('transform'), /translate\(100\.0px, 100\.0px\)/);
});

test('a zone fades in from its moment, and one destroyed fades out and goes with its chip', () => {
  const objects = [zone('z1', { since: 900 })];
  const p = page(objects);
  const alphaOf = (ops) => ops.filter(([k]) => k === 'globalAlpha').map(([, v]) => v);
  assert.ok(p.frames.length === 1, 'frames while it comes');
  const early = Math.max(...alphaOf(p.draw()));
  p.setNow(2000);
  const full = Math.max(...alphaOf(p.draw()));
  assert.ok(early < full, `${early} < ${full}`);
  assert.equal(p.frames[0](), false, 'settled: the frames stop');
  objects[0] = { ...objects[0], wreck: { at: 2000 } };
  p.setNow(2100);
  p.changed();
  p.draw();
  assert.equal(p.chips()[0].hidden, true, 'a destroyed zone hides its chip');
  p.setNow(2500);
  assert.equal(p.frames.at(-1)(), false);
  assert.equal(p.chips().length, 0, 'gone after the fade');
  assert.equal(p.zones.outline('z1'), null);
});
