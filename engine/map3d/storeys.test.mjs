// The floors of a raised map on a stand-in of the scene: they come and go as the server tells of them.

import { click, dom } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';

const { raiseFloors } = await import('./storeys.ts');
THREE.TextureLoader.prototype.loadAsync = () => new Promise(() => {});

const MAP = { v: 1, image: 'a.webp', width: 12, grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [], wallHeight: 4 };
const floor = (id, y, places = []) => ({ id, name: id, y, places, image: `/${id}`, picture: { w: 1, h: 1 } });

function setup(role = 'gm', map = {}) {
  const listeners = new Map();
  const hear = (event, fn) => void listeners.set(event, [...(listeners.get(event) ?? []), fn]);
  const requests = [];
  const calls = { set: [], shown: [], flights: [] };
  let lead = null;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(6, 10, 12);
  const ctx = {
    scene: new THREE.Scene(), ui: { hud: document.createElement('div'), flashHint() {} },
    input: { dragging: () => ctx.dragging === true, layer: () => () => {}, bindKey: () => () => {} },
    rig: { camera, controls: { target: new THREE.Vector3(6, 0, 4) }, isLocked: () => ctx.locked === true, flyTo: (v) => void calls.flights.push(v) },
    device: { weak: true, reducedMotion: true }, renderer: { capabilities: { getMaxAnisotropy: () => 1 } },
    built: { places: [], picking: new THREE.Group(), origin: new THREE.Vector3() },
    addFrame: () => () => {}, markDirty() {}, redraw() {},
    storeys: { set: (...a) => calls.set.push(a), show: (i) => calls.shown.push(i), lead: (by) => void (lead = by) },
  };
  const table = {
    ctx, role,
    store: {
      wire: { on: hear, request: async (event, req) => (requests.push([event, req]), { ok: true, walls: [2, 2, 8, 2], low: [], doors: [] }) },
      on: () => () => {}, tokens: () => [], phase: () => 'ready', settings: () => ({}),
    },
  };
  const sight = { onChange: () => () => {}, doors: () => [], paint() {} };
  const fog = { texture: new THREE.Texture(), color: new THREE.Color(), opacity: 1, closed: () => false, onChange: () => () => {} };
  const raised = raiseFloors(table, { map: { ...MAP, ...map }, size: { w: 12, h: 8 }, image: '/a' }, sight, fog, { gridOn: () => true });
  const tell = (floors) => { for (const fn of listeners.get('floors')) fn(floors && { ground: 'Зал', floors }); };
  return { ctx, raised, calls, requests, tell, lead: () => lead, levels: () => calls.set.at(-1)[0] };
}
/** How high the walls of a floor stand. */
const wallTop = (root) => {
  const walls = root.children.find((c) => c.name === 'map-walls');
  const at = walls.geometry.getAttribute('position');
  return Math.max(...Array.from({ length: at?.count ?? 0 }, (_, i) => at.getY(i)));
};

beforeEach(() => dom.reset());

test('a floor nobody told of leaves nothing in the scene and asks for nothing', async () => {
  const b = setup('player');
  await new Promise((done) => setTimeout(done));
  assert.deepEqual(b.levels(), []);
  assert.deepEqual(b.requests, [['walls:parts', {}]]);
  assert.equal(b.raised.floors.list().length, 1);
});

test('floors come over the map as the server tells of them, and go', async () => {
  const b = setup();
  b.tell([floor('mid', 3, [{ id: 'bed', name: 'Кровать', note: '', at: [2, 2] }]), floor('top', 6)]);
  assert.deepEqual(b.levels().map((l) => [l.def.id, l.def.y, l.def.slack, l.group.position.y]), [['floor-mid', 3, 0.5, 3], ['floor-top', 6, 0.5, 6]]);
  const [bed] = b.calls.set.at(-1)[1];
  assert.deepEqual([bed.level, bed.target.y, b.raised.floorOf(bed)], ['floor-mid', 3.3, 'mid']);
  await new Promise((done) => setTimeout(done));
  assert.deepEqual(b.requests.flatMap(([, r]) => r.floor ?? []), ['mid', 'top']);
  const kept = b.levels()[1].group;
  b.tell([floor('top', 6)]);
  assert.deepEqual(b.levels().map((l) => l.group), [kept], 'the one that stays is not built anew');
  b.tell(null);
  assert.deepEqual(b.levels(), []);
});

test('the walls do not go through the floor above, and reach it while it is looked at', async () => {
  const b = setup('gm', { wallHeight: 1.2 });
  b.tell([floor('mid', 3)]);
  await new Promise((done) => setTimeout(done));
  assert.ok(Math.abs(wallTop(b.ctx.scene) - 1.2) < 1e-6);
  b.raised.floors.show(1);
  assert.ok(wallTop(b.ctx.scene) > 2.5 && wallTop(b.ctx.scene) < 3 - 0.16);
  b.raised.floors.show(0);
  assert.ok(Math.abs(wallTop(b.ctx.scene) - 1.2) < 1e-6);
  const high = setup('gm', { wallHeight: 4 });
  high.tell([floor('mid', 2)]);
  await new Promise((done) => setTimeout(done));
  assert.ok(wallTop(high.ctx.scene) < 2 - 0.16);
});

test('the look goes to another floor as it is; a drag and a locked camera keep the floor', () => {
  const b = setup();
  b.tell([floor('mid', 3)]);
  b.raised.floors.show(1);
  assert.deepEqual(b.calls.flights.map((v) => [v.position.y, v.target.y]), [[13, 3]]);
  assert.equal(b.calls.shown.at(-1), 1);
  b.ctx.dragging = true;
  b.lead().go(0);
  assert.equal(b.raised.floors.at(), 1);
  b.ctx.dragging = false;
  b.ctx.locked = true;
  click([...b.ctx.ui.hud.querySelectorAll('.floors-go')].at(-1));
  assert.equal(b.raised.floors.at(), 1, 'the GM holds the view');
});

test('what stands under the floor looked at is covered, on it and over it not', () => {
  const b = setup();
  b.tell([floor('mid', 3), floor('top', 6)]);
  const covered = (y) => b.lead().covered({ x: 5, y, z: 5 });
  assert.deepEqual([covered(0), covered(3)], [false, false]);
  b.raised.floors.show(1);
  assert.deepEqual([covered(0), covered(3), covered(6)], [true, false, false]);
  assert.equal(b.lead().covered({ x: 50, y: 0, z: 5 }), false, 'past the edge of the floor');
  assert.equal(b.lead().floorEnd([5, 0, 5], 1, 0, 100), Infinity);
  assert.ok(Math.abs(b.lead().floorEnd([5, 3, 5], 1, 0, 100) - 7) < 0.11);
});
