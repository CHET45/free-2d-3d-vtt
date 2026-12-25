// The floors of a raised map on a stand-in of the scene: they come and go as the server tells of them.

import { click, dom } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';

const { raiseFloors } = await import('./storeys.ts');
const { createSurfaces } = await import('../surfaces.ts');
const { LEFT_MS } = await import('../floors/left.ts');
THREE.TextureLoader.prototype.loadAsync = () => new Promise(() => {});

const MAP = { v: 1, image: 'a.webp', width: 12, grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [], wallHeight: 4 };
const floor = (id, y, places = []) => ({ id, name: id, y, places, image: `/${id}`, picture: { w: 1, h: 1 } });

function setup(role = 'gm', map = {}, o = {}) {
  const listeners = new Map();
  const hear = (event, fn) => void listeners.set(event, [...(listeners.get(event) ?? []), fn]);
  const requests = [];
  const calls = { set: [], shown: [], flights: [], screens: [] };
  let lead = null;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(6, 10, 12);
  const ctx = {
    scene: new THREE.Scene(), ui: { hud: document.createElement('div'), flashHint() {} },
    input: { dragging: () => ctx.dragging === true, layer: () => () => {}, bindKey: () => () => {} },
    rig: { camera, controls: { target: new THREE.Vector3(6, 0, 4) }, isLocked: () => ctx.locked === true, flyTo: (v) => void calls.flights.push(v) },
    device: { weak: true, reducedMotion: true }, renderer: { capabilities: { getMaxAnisotropy: () => 1 } },
    built: { places: [], picking: new THREE.Group(), origin: new THREE.Vector3() },
    addScreens: (list) => (calls.screens.push(list), () => {}), addFrame: () => () => {}, markDirty() {}, redraw() {},
    storeys: { set: (...a) => calls.set.push(a), show: (i) => calls.shown.push(i), lead: (by) => void (lead = by) },
  };
  const table = {
    ctx, role,
    store: {
      wire: { on: hear, request: async (event, req) => (requests.push([event, req]), { ok: true, walls: [2, 2, 8, 2], low: [], doors: [] }) },
      on: () => () => {}, tokens: () => [], phase: () => 'ready', settings: () => ({}),
    },
  };
  const sight = { onChange: () => () => {}, doors: () => o.doors ?? [], paint() {}, unknown: (x) => x > (o.seen ?? Infinity) };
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

test('the picture of a floor is let go a while after it was left, and loaded anew when it is looked at again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { loadAsync } = THREE.TextureLoader.prototype;
  const { createElement } = document;
  t.after(() => {
    THREE.TextureLoader.prototype.loadAsync = loadAsync;
    document.createElement = createElement;
  });
  document.createElement = (tag) => Object.assign(createElement.call(document, tag), tag === 'canvas' ? { getContext: () => null } : {});
  const asked = [];
  let gone = 0;
  THREE.TextureLoader.prototype.loadAsync = async (url) => {
    asked.push(url);
    const map = new THREE.Texture({ naturalWidth: 8, naturalHeight: 8 });
    map.addEventListener('dispose', () => gone++);
    return map;
  };
  const settled = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const b = setup();
  b.tell([{ ...floor('mid', 3), small: '/mid-less' }, floor('top', 6)]);
  const over = (i) => b.levels()[i].group.getObjectByName('map-floor-over').material;
  b.raised.floors.show(2);
  await settled();
  assert.deepEqual(asked, ['/mid-less', '/top'], 'the smaller copy where there is one');
  b.raised.floors.show(1);
  t.mock.timers.tick(LEFT_MS - 1);
  b.raised.floors.show(2);
  t.mock.timers.tick(LEFT_MS);
  await settled();
  assert.deepEqual([asked.length, gone], [2, 0], 'a glance down and back loads nothing');
  b.raised.floors.show(0);
  t.mock.timers.tick(LEFT_MS);
  assert.equal(gone, 2);
  assert.deepEqual([over(0).map, over(1).map], [null, null]);
  b.raised.floors.show(1);
  await settled();
  assert.deepEqual(asked.slice(2), ['/mid-less']);
  assert.ok(over(0).map);
  assert.equal(over(1).map, null);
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

test('a way over the map ends at the walls, the closed doors, and where the player never looked', async () => {
  const door = (open) => ({ id: 'd', a: [9, 0], b: [9, 8], open });
  const end = async (role, o, z, dz) => {
    const b = setup(role, {}, o);
    await new Promise((done) => setTimeout(done));
    return b.lead().floorEnd([5, 0, z], dz === 0 ? 1 : 0, dz, 100);
  };
  // the wall of every bench runs from (2, 2) to (8, 2)
  assert.equal(await end('gm', {}, 5, -1), 3);
  assert.equal(await end('player', { doors: [door(false)] }, 5, 0), 4);
  assert.equal(await end('player', { doors: [door(true)] }, 5, 0), Infinity);
  assert.ok(Math.abs(await end('player', { doors: [door(false)], seen: 7 }, 5, 0) - 2.1) < 0.11);
  assert.equal(await end('gm', { seen: 7 }, 5, 0), Infinity, 'nothing is unknown to the game master');
});

/** Real rays over the raised floors, from above and before them. */
function rays(b) {
  const RECT = { left: 0, top: 0, width: 1600, height: 900 };
  const camera = new THREE.PerspectiveCamera(40, RECT.width / RECT.height, 0.1, 500);
  camera.position.set(5, 14, 14);
  camera.lookAt(5, 2, 3);
  camera.updateMatrixWorld();
  const ground = new THREE.Mesh(new THREE.BoxGeometry(12, 0.3, 8), new THREE.MeshStandardMaterial());
  ground.position.set(6, -0.15, 4);
  b.ctx.scene.add(ground, ...b.levels().map((l) => l.group));
  b.ctx.scene.updateMatrixWorld(true);
  const s = createSurfaces({
    camera, canvas: { getBoundingClientRect: () => RECT }, standOn: [ground, ...b.levels().map((l) => l.group)],
    built: { roof: new THREE.Group(), ceilings: [], walls: [], skip: [] }, pieces: { get: () => undefined, ownerAt: () => null, rooms: () => [] },
  });
  for (const list of b.calls.screens) s.addScreens(list);
  const at = (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return [(v.x * 0.5 + 0.5) * RECT.width, (-v.y * 0.5 + 0.5) * RECT.height];
  };
  return { s, at, camera };
}

test('a figurine is put on the floor behind a low wall, never on the wall, upstairs as well as below', async () => {
  const b = setup('gm', { wallHeight: 1.2 });
  b.tell([floor('mid', 3)]);
  await new Promise((done) => setTimeout(done));
  const { s, at, camera } = rays(b);
  const y = (p) => Math.round(p.y * 1000) / 1000;
  const top = at(5, 4.196, 2);
  assert.equal(y(s.pickGround(...top)), 4.196, 'the wall is there');
  assert.equal(y(s.pickGround(...top, { feet: true })), 3);
  assert.equal(y(s.groundBelow(new THREE.Vector3(5, 3, 2), 1.3, { feet: true })), 3);
  assert.equal(y(s.pickSpot(...top)), 3, 'the ruler and a mark agree');
  // the wall is a cover, the floor too
  const depth = (x, h, z) => camera.position.distanceTo(new THREE.Vector3(x, h, z));
  assert.ok(Math.abs(s.depthAt(...top) - depth(5, 4.196, 2)) < 0.01);
  assert.ok(s.depthAt(...at(5, 1, 3)) < depth(5, 1, 3) - 1);
  // the lower floor, the upper one hidden
  b.levels()[0].group.visible = false;
  const low = at(5, 1.196, 2);
  assert.ok(Math.abs(s.depthAt(...low) - depth(5, 1.196, 2)) < 0.01);
  assert.equal(y(s.pickGround(...low, { feet: true })), 0);
  assert.equal(y(s.pickSpot(...low)), 0);
  assert.ok(Math.abs(s.pickGround(...at(5, 0, 5), { feet: true }).z - 5) < 0.01);
});

test('behind a high wall that stands nobody is put, upstairs as well as below', async () => {
  const b = setup('gm', { wallHeight: 2.6 });
  b.tell([floor('mid', 3)]);
  await new Promise((done) => setTimeout(done));
  const { s, at } = rays(b);
  // the stand-in has no frames, so the walls stay as built
  assert.equal(s.pickGround(...at(5, 3.5, 2.12), { feet: true }), null);
  b.levels()[0].group.visible = false;
  assert.equal(s.pickGround(...at(5, 0.5, 2.12), { feet: true }), null);
  assert.ok(s.pickGround(...at(5, 0, 4), { feet: true }));
});

test('the darkness over an upper floor is no floor', async (t) => {
  const { createElement } = document;
  t.after(() => (document.createElement = createElement));
  document.createElement = (tag) => Object.assign(createElement.call(document, tag), tag === 'canvas' ? { getContext: () => null } : {});
  const b = setup('player');
  b.tell([floor('mid', 3)]);
  await new Promise((done) => setTimeout(done));
  assert.ok(b.levels()[0].group.getObjectByName('map-fog'));
  const { s, at } = rays(b);
  assert.ok(Math.abs(s.pickGround(...at(5, 3, 5)).y - 3) < 1e-6);
});
