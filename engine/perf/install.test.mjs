// `window.__perf` bound to a page: the host reads renderer.info, moves the camera through the rig with force,
// sets only known switches, plays abilities through window.__fx, and moves scene objects and puts them back.
// The page is a stand-in AppContext.

import { dom, FakeEvent } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

void dom;
const { perfHost, installPerf } = await import('./install.ts');

function fakeCtx() {
  const scene = new THREE.Scene();
  const level = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(20, 1, 10));
  floor.position.set(0, -0.5, 0);
  level.add(floor);
  scene.add(level);
  const crate = new THREE.Group();
  crate.name = 'crate';
  crate.position.set(2, 0, 3);
  scene.add(crate);
  const camera = new THREE.PerspectiveCamera(40, 1.6);
  camera.position.set(10, 5, 0);
  const flights = [];
  const toggles = [];
  let dirty = 0;
  const lifted = { group: new THREE.Group(), upper: new THREE.Group() };
  const pieceState = { door: 'merged' };
  const settled = [];
  const ctx = {
    root: { clientWidth: 1600, clientHeight: 900 },
    def: { title: 'Пример' },
    scene,
    renderer: {
      info: { render: { calls: 12, triangles: 3400, frame: 77 } },
      getPixelRatio: () => 1.5,
      getContext: () => { throw new Error('no GL here'); },
    },
    rig: {
      camera,
      controls: { target: new THREE.Vector3(0, 1, 0) },
      flyTo: (view, instant, force) => flights.push({ view, instant, force }),
    },
    built: { levels: [{ group: level }], scenery: new THREE.Group(), roof: new THREE.Group(), places: [] },
    state: { quality: true, motion: false },
    setToggle: (id, on) => { toggles.push([id, on]); ctx.state[id] = on; },
    markDirty: () => { dirty++; },
    groundBelow: (p) => (p.x > 0 ? new THREE.Vector3(p.x, 2, p.z) : null),
    spawnPoint: () => new THREE.Vector3(1, 0, 1),
    pieces: {
      get: (key) => (key in pieceState ? {} : undefined),
      state: (key) => pieceState[key],
      lift: (key) => { pieceState[key] = 'lifted'; return lifted; },
      settle: (key) => { pieceState[key] = 'merged'; settled.push(key); },
    },
  };
  return { ctx, flights, toggles, crate, lifted, settled, get dirty() { return dirty; } };
}

test('the host reads renderer.info, the camera and the page', () => {
  const f = fakeCtx();
  const h = perfHost(f.ctx);
  assert.deepEqual(h.info(), { calls: 12, triangles: 3400, frames: 77 });
  assert.deepEqual(h.getView(), { position: [10, 5, 0], target: [0, 1, 0] });
  assert.equal(h.fov(), 40);
  assert.deepEqual(h.meta(), { scene: 'Пример', width: 1600, height: 900, dpr: 1.5, gpu: null });
  h.force();
  assert.equal(f.dirty, 1);
});

test('with the shadow cache a forced frame is a redraw over the cached map; a moved object marks shadows', () => {
  const f = fakeCtx();
  const calls = [];
  f.ctx.redraw = () => calls.push('redraw');
  f.ctx.markShadows = () => calls.push('shadows');
  const h = perfHost(f.ctx);
  h.force();
  const grip = h.grab('crate');
  grip.move([1, 0, 0]);
  grip.release();
  assert.deepEqual(calls.slice(0, 2), ['redraw', 'shadows']);
});

test('setView flies at once and with force, so a locked camera still moves', () => {
  const f = fakeCtx();
  perfHost(f.ctx).setView({ position: [1, 2, 3], target: [4, 5, 6] });
  assert.equal(f.flights.length, 1);
  const { view, instant, force } = f.flights[0];
  assert.deepEqual(view.position.toArray(), [1, 2, 3]);
  assert.deepEqual(view.target.toArray(), [4, 5, 6]);
  assert.equal(instant, true);
  assert.equal(force, true);
});

test('the box is what is built, and the walk without places passes the entry point', () => {
  const h = perfHost(fakeCtx().ctx);
  const b = h.box();
  assert.deepEqual(b.min, [-10, -1, -5]);
  assert.deepEqual(b.max, [10, 0, 5]);
  assert.deepEqual(h.walkPoints(), [[-5, 0, 1], [7, 0, 1]]);
  assert.equal(h.ground([1, 0, 0]), 2);
  assert.equal(h.ground([-1, 0, 0]), null);
});

test('toggle sets known switches and answers undefined for others', () => {
  const f = fakeCtx();
  const h = perfHost(f.ctx);
  assert.equal(h.toggle('quality', false), true);
  assert.equal(h.toggle('fog', true), undefined);
  assert.deepEqual(f.toggles, [['quality', false]]);
  assert.deepEqual(h.toggles(), { quality: false, motion: false });
});

test('preset previews a graphics preset through the settings of the page, never kept; unknown ids and pages without settings say false', () => {
  const f = fakeCtx();
  const h = perfHost(f.ctx);
  assert.equal(h.preset('low'), false, 'no settings on this page');
  const seen = [];
  f.ctx.quality = { preview: (id) => seen.push(id) };
  assert.equal(h.preset('low'), true);
  assert.equal(h.preset('ultra'), false);
  assert.equal(h.preset(null), true);
  assert.deepEqual(seen, ['low', null]);
});

test('a named object is moved from its place and put back', () => {
  const f = fakeCtx();
  const grip = perfHost(f.ctx).grab('crate');
  grip.move([1.5, 0, 0]);
  assert.deepEqual(f.crate.position.toArray(), [3.5, 0, 3]);
  grip.release();
  assert.deepEqual(f.crate.position.toArray(), [2, 0, 3]);
  assert.equal(perfHost(f.ctx).grab('nothing'), null);
});

test('a piece of the scene file is lifted, both of its groups move, and it goes back into the merged mesh', () => {
  const f = fakeCtx();
  const grip = perfHost(f.ctx).grab('door');
  grip.move([0, 0, 2]);
  assert.equal(f.lifted.group.position.z, 2);
  assert.equal(f.lifted.upper.position.z, 2);
  grip.release();
  assert.equal(f.lifted.group.position.z, 0);
  assert.deepEqual(f.settled, ['door']);
});

test('a hidden piece is refused and stays hidden: moving what is not drawn measures nothing', () => {
  const f = fakeCtx();
  f.ctx.pieces.state = (key) => (key === 'door' ? 'hidden' : undefined);
  let lifts = 0;
  f.ctx.pieces.lift = () => { lifts++; return f.lifted; };
  assert.throws(() => perfHost(f.ctx).grab('door'), /"door" is hidden/);
  assert.equal(lifts, 0);
  assert.deepEqual(f.settled, []);
});

test('a piece the objects layer already holds lifted is moved and put back, but left lifted', () => {
  const f = fakeCtx();
  f.ctx.pieces.state = () => 'lifted';
  f.lifted.group.position.set(1, 0, 0);
  const grip = perfHost(f.ctx).grab('door');
  grip.move([0, 0, 2]);
  assert.deepEqual(f.lifted.group.position.toArray(), [1, 0, 2]);
  grip.release();
  assert.deepEqual(f.lifted.group.position.toArray(), [1, 0, 0]);
  assert.deepEqual(f.settled, [], 'the layer owns it');
});

test('onVisibility listens for visibilitychange and stops listening', () => {
  const h = perfHost(fakeCtx().ctx);
  let heard = 0;
  const off = h.onVisibility(() => heard++);
  document.dispatchEvent(new FakeEvent('visibilitychange'));
  off();
  document.dispatchEvent(new FakeEvent('visibilitychange'));
  assert.equal(heard, 1);
});

test('an ability is staged on the figurines, keeps the camera, and plays through window.__fx', async () => {
  const f = fakeCtx();
  const calls = [];
  const developer = { view: 'top' };
  globalThis.__fx = {
    options: () => developer,
    stage: (o) => calls.push(['stage', o]),
    play: async (id) => { calls.push(['play', id]); return { duration: 1.25 }; },
    stop: () => calls.push(['stop']),
    clear: (o) => calls.push(['clear', o]),
  };
  try {
    const h = perfHost(f.ctx);
    assert.deepEqual(await h.ability({ id: 'zap', at: 'tok_1' }), { duration: 1.25 });
    h.stopAbility();
    // stand-ins and the preview go away, and the developer's stage options come back
    assert.deepEqual(calls, [['stage', { caster: 'tok_1', view: 'keep', caption: false }], ['play', 'zap'], ['stop'], ['clear', developer]]);
    calls.length = 0;
    h.stopAbility();
    assert.deepEqual(calls, [], 'nothing to put back a second time');
  } finally {
    delete globalThis.__fx;
  }
  await assert.rejects(perfHost(f.ctx).ability({ id: 'zap' }), /__fx/);
});

test('installPerf puts window.__perf up and takes it down', () => {
  const off = installPerf(fakeCtx().ctx);
  assert.equal(typeof window.__perf.run, 'function');
  assert.equal(typeof window.__perf.report, 'function');
  off();
  assert.equal(window.__perf, undefined);
});
