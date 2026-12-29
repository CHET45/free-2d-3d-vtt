// The object layer on the bench: the real table and store on a fake socket, a real scene built with the scene builder
// and its pieces, and the app context completed with what the layer reads. The zone layer, the wrecks, the card, the
// blocking and the model loader are stand-ins (module hooks, as the page tests stub modules), so these tests hold
// whatever later packages put into those files.

import { dom } from '../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { rawOf, viewV2 } from './view-kit.mjs';
import * as THREE from 'three';

const STUBS = {
  '/engine/table/objects/zones.ts': `
    export function createZoneLayer(table, o) {
      const z = { o, calls: [], sync() { z.calls.push('sync'); }, tick() { z.calls.push('tick'); return globalThis.zoneBusy === true; },
        place() { z.calls.push('place'); }, dispose() { z.calls.push('dispose'); } };
      globalThis.zoneLayer = z;
      return z;
    }`,
  '/engine/table/objects/wreck.ts': `
    export function createWreckLayer() {
      const w = { asked: [], levels: 0, refreshVisibility() { w.levels += 1; }, sync() {}, tick: () => false, pick: (ray) => globalThis.wreckPick?.(ray) ?? null,
        near(box, o) { w.asked.push(o); return globalThis.wreckNear ?? []; }, dispose() {} };
      globalThis.wreckLayer = w;
      return w;
    }`,
  '/engine/table/objects/card.ts': `
    export function mountObjectCard() {
      const c = { refreshed: 0, refresh() { c.refreshed++; }, dispose() { c.disposed = true; } };
      globalThis.objectCard = c;
      return c;
    }`,
  '/engine/table/tokens/attach.ts': `
    export const tokenLayer = () => globalThis.figures ?? null;`,
  '/engine/table/objects/blocking.ts': `
    export const solidsOf = () => [];
    export function createBlocking() { return { list: () => [], dispose() {} }; }`,
  '/engine/table/figure/images.ts': `
    export const loadBitmap = (id) => globalThis.bitmaps?.[id] ?? Promise.reject(new Error('no picture'));
    export const probeAlpha = () => null;
    export const cachedBitmap = () => null;`,
  '/engine/table/figure/model.ts': `
    import * as THREE from 'three';
    export function modelSide() { return 1024; }
    export function acquireModel(id) {
      const spec = globalThis.modelSpecs?.[id];
      if (!spec) return Promise.reject(new Error('no file'));
      return Promise.resolve({
        template: { id, stats: { drawCalls: spec.draws, triangles: spec.tris, textureBytes: 0 }, metrics: { height: 1 } },
        release() { globalThis.modelLog.push('release:' + id); },
      });
    }
    export function createModelFigure(template) {
      const object = new THREE.Group();
      const g = new THREE.BoxGeometry(0.3, 1, 0.3);
      g.translate(0, 0.5, 0);
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
      mesh.name = 'model-figure';
      mesh.castShadow = true;
      mesh.userData.own = mesh.material;
      object.add(mesh);
      return { kind: 'model', object, metrics: template.metrics, billboard: false, setSkin() {}, setQuality() {},
        stats: () => template.stats, dispose() { globalThis.modelLog.push('dispose:' + template.id); } };
    }`,
};

registerHooks({
  load(url, context, nextLoad) {
    for (const [tail, source] of Object.entries(STUBS)) {
      if (url.endsWith(tail)) return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { snapshot, tableBench, settle, card: charCard, sheet, token } = await import('../ui/bench.mjs');
const { createBuilder } = await import('../../scene.ts');
const { room } = await import('../../room.ts');
const { createScenePieces, faceOf } = await import('../../scene-pieces.ts');
const { attachObjects, objectsLayer } = await import('./attach.ts');
const { extraOf, GLIDE_S } = await import('./layer.ts');
const { modelsWithin, MODEL_BUDGET, MODEL_BUDGET_WEAK, HEAVY_VERTS } = await import('./budget.ts');
const { WEAR_DARK, GHOST_OPACITY } = await import('./batch.ts');
const { REFLOOR_NEAR } = await import('../../world/camera-limits.ts');
const { LIMITS } = await import('../../../shared/limits.ts');

beforeEach(() => {
  dom.reset();
  globalThis.modelSpecs = {};
  globalThis.modelLog = [];
  globalThis.wreckNear = undefined;
  globalThis.wreckPick = undefined;
  globalThis.zoneBusy = false;
});

const W = 800;
const H = 600;
const ORIGIN = [-3, 0, -2];
const SQUARE = [[0, 0], [6, 0], [6, 4], [0, 4]];
const wood = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, name: 'wood' });
const stone = new THREE.MeshStandardMaterial({ color: 0x777777, name: 'stone' });
const CRATE = { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#808080' }] };
const DRAWING = { kind: 'tube', pts: Array.from({ length: 30 }, (_, i) => [i * 0.1, 0.2, Math.sin(i / 2) * 0.3]), r: 0.05, color: '#aa3300' };

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

/** A room with a door and a window, a bar of two parts, a loose crate of the file, scenery, and a second level. */
function buildScene(more) {
  const scene = new THREE.Scene();
  const def = {
    title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {}, origin: ORIGIN,
    levels: [{ id: 'ground', name: 'Низ', y: 0 }, { id: 'up', name: 'Верх', y: 3 }],
  };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  room(b, {
    outline: SQUARE, height: 3, cut: 1.2, outer: b.m.siding, inner: b.m.plaster, trim: b.m.darkWood, floor: b.m.floor,
    openings: [{ wall: 2, at: 2, width: 1.2, height: 2.2 }, { wall: 2, at: 4.5, width: 1, height: 2, sill: 0.9 }],
  });
  b.object({ id: 'bar', name: 'Стойка', note: 'Длинная стойка.' }, (k) => {
    k.block(1, 1, 0.5, wood, 2, 0, 1.5, 0.5);
    k.cyl(0.2, 0.2, 0.8, stone, 4, 0, 1, 12);
  });
  b.kit().block(0.4, 0.4, 0.4, wood, 5, 0, 3);
  b.scenery.block(2, 0.5, 2, stone, 20, 0, 20);
  more?.(b);
  const built = finish();
  scene.updateMatrixWorld(true);
  return { scene, built, pieces: createScenePieces(built) };
}

const shownChain = (o) => {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
};

function setup({ role = 'player', device = {}, state = {}, chars = [], tokens = [], debug = false, o = {}, page = {}, more } = {}) {
  const b = tableBench({ role, name: role === 'gm' ? 'Ведущий' : 'Аня' });
  const ctx = b.app.ctx;
  const s = buildScene(more);
  ctx.scene = s.scene;
  ctx.built = s.built;
  ctx.pieces = s.pieces;
  ctx.def = { lighting: 'day' };
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
  camera.position.set(0, 14, 14);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  ctx.rig.camera = camera;
  ctx.renderer = { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) }, info: { render: { calls: 0 } } };
  ctx.device = { coarse: false, reducedMotion: false, weak: false, ...device };
  Object.assign(ctx.state, { labels: true, motion: true, quality: true, cutaway: true, 'level:up': true, ...state });
  ctx.shownAt = (y) => ctx.state['level:up'] || y < 3 + ORIGIN[1] - 1;
  ctx.pickFace = (x, y) => {
    const r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, -(y / H) * 2 + 1), camera);
    ctx.scene.updateMatrixWorld();
    const hits = r.intersectObjects([...s.built.levels.map((l) => l.group), s.built.scenery], true);
    const hit = hits.find((h) => h.object.isMesh && !s.built.skip.includes(h.object) && shownChain(h.object));
    return hit ? faceOf(hit) : null;
  };
  Object.assign(ctx, page);
  b.inputs = [];
  ctx.input.layer = (handler, order) => {
    const e = { handler, order };
    b.inputs.push(e);
    return () => b.inputs.splice(b.inputs.indexOf(e), 1);
  };
  b.frames = [];
  ctx.addFrame = (hooks) => {
    b.frames.push(hooks);
    return () => b.frames.splice(b.frames.indexOf(hooks), 1);
  };
  b.toggles = [];
  ctx.onToggle = (fn) => b.toggles.push(fn);
  b.toggle = (id, value) => {
    ctx.state[id] = value;
    for (const fn of b.toggles) fn(id, value);
  };
  b.you = { role, name: role === 'gm' ? 'Ведущий' : 'Аня' };
  const before = location.search;
  if (debug) location.search = '?debug';
  b.layer = attachObjects(b.table, o);
  location.search = before;
  b.show = (objects, extra = {}) => {
    const snap = snapshot({ you: b.you, chars, tokens });
    snap.table.env = { block: true, undo: null, redo: null, objects };
    if (extra.turn) snap.table.turn = extra.turn;
    b.connect(snap);
    b.frame();
  };
  b.change = (d) => {
    b.delta(d);
    b.frame();
  };
  b.frame = (dt = 1 / 60) => b.frames.reduce((drew, h) => (h.tick?.(dt, 0) === true) || drew, false);
  b.objects = () => ctx.scene.getObjectByName('objects');
  b.batchMeshes = () => {
    const out = [];
    ctx.scene.traverse((n) => {
      if (n.isMesh && /^objects-(matte|metal|glass|glow|ghost)/.test(n.name)) out.push(n);
    });
    return out;
  };
  b.alone = (id) => ctx.scene.getObjectByName(`object-${id}`);
  b.screen = (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
  };
  b.input = () => b.inputs.find((e) => e.order === 90).handler;
  b.side = (key) => s.built.rooms.flatMap((r) => r.sides).find((x) => x.key === key);
  return b;
}

/** An object as a player's page gets it. */
function shape(id, { shape: spec = CRATE, ...o } = {}) {
  return viewV2({
    view: 'public', rev: 1, id, body: { kind: 'shape', shape: spec }, name: 'Ящик', note: '', p: [8, 0, 8], ry: 0, s: 1,
    solid: true, walk: false, aura: null, wreck: null, rounds: null, by: '', since: 1000, wear: 0, ...o,
  });
}
/** The record of a piece of the scene file. */
function piece(id, o = {}) {
  return viewV2({
    view: 'public', rev: 1, id, body: o.body ?? { kind: 'piece' }, name: 'Стойка', note: '', p: [0, 0, 0], ry: 0, s: 1, solid: true,
    walk: false, aura: null, wreck: null, rounds: null, by: '', since: 1000, wear: 0, ...o,
  });
}
/** The same as the game master's page gets it. */
const gm = (v, extra = {}) => viewV2({
  ...rawOf(v), view: 'gm', tpl: null, base: null, gmNotes: '', hidden: false, gone: false, hp: 0, hpMax: 0, tough: 0, shatter: false,
  ability: null, cast: null, ...extra,
});
const fight = (ref) => ({
  round: 1, seq: 1, active: 'e1', back: false,
  order: [{ id: 'e1', tokens: [], env: { name: 'Ловушка', hidden: false, ref: { kind: 'object', id: ref } }, init: null, mine: false }],
});
const sizeOf = (o) => {
  o.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(o);
};
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const above = (box, y = 0.1) => new THREE.Box3(new THREE.Vector3(box.min.x - 0.05, y, box.min.z - 0.05), new THREE.Vector3(box.max.x + 0.05, box.max.y + 0.05, box.max.z + 0.05));
const crateBox = (x, z) => new THREE.Box3(new THREE.Vector3(x - 0.5, 0, z - 0.5), new THREE.Vector3(x + 0.5, 1, z + 0.5));

// ── an empty table ──────────────────────────────────────────────────────────

test('a table without objects adds nothing to draw, picks nothing it did not pick and asks for no frame', () => {
  const b = setup();
  const count = () => {
    let n = 0;
    b.app.ctx.scene.traverse((x) => x.isMesh && n++);
    return n;
  };
  const meshes = count();
  b.show([]);
  assert.equal(count(), meshes);
  assert.equal(b.objects().children.length, 0);
  assert.equal(b.frame(), false);
  const p = b.screen(10, 0, 10);
  assert.equal(b.input().click(p), false, 'a click on nothing goes on to the places');
  assert.equal(b.input().hover(p), null);
  assert.equal(objectsLayer(b.app.ctx), b.layer);
});

test('the frame hook marks shadows only when an object or a wreck moved, not for a busy zone', () => {
  const b = setup();
  const hook = b.frames[0];
  b.frame();
  globalThis.zoneBusy = true;
  assert.equal(hook.tick(1 / 60, 0), true, 'a spinning zone asks for the frame');
  assert.equal(hook.shadows(), false, 'zones cast nothing: the cached shadow map stays');
  globalThis.zoneBusy = false;
  onClock(b, (at) => {
    at(10_000);
    b.show([shape('a')]);
    b.frame();
    b.change({ objects: [shape('a', { rev: 2, p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE })] });
    at(10_800);
    assert.equal(hook.tick(1 / 60, 0), true);
    assert.equal(hook.shadows(), true, 'a moving object casts');
  });
});

test('attachObjects registers shared-prop selection before figures, ordinary objects at 90, Escape at 15 and one frame hook', () => {
  const b = setup();
  assert.deepEqual(b.inputs.map((e) => e.order), [110, 90]);
  assert.ok(b.app.keys.some((k) => k.code === 'Escape' && k.order === 15));
  assert.equal(b.frames.length, 1);
  assert.equal(b.layer.looseNear(new THREE.Box3(), { hidden: true }).length, 0);
  globalThis.zoneBusy = true;
  assert.equal(b.frame(), true, 'the zones ask for a frame through the same hook');
  b.frames[0].place(W, H);
  assert.ok(globalThis.zoneLayer.calls.includes('place'));
  assert.throws(() => attachObjects(b.table), /attached already/);
  b.layer.dispose();
  assert.equal(b.inputs.length, 0);
  assert.equal(b.frames.length, 0);
  assert.equal(objectsLayer(b.app.ctx), null);
  assert.ok(globalThis.zoneLayer.calls.includes('dispose'));
  assert.equal(globalThis.objectCard.disposed, true);
});

// ── «Картинка» ──────────────────────────────────────────────────────────────

test('a low thing with a picture is the picture alone, whole in its outline; a tall one wears it on top; until it loads the body stands in', async () => {
  const createElement = document.createElement;
  document.createElement = (tag) => (tag === 'canvas' ? { width: 0, height: 0, getContext: () => ({ drawImage() {} }) } : createElement.call(document, tag));
  try {
    let arrive;
    globalThis.bitmaps = { art: new Promise((done) => (arrive = done)) };
    const RUG = { kind: 'parts', parts: [{ kind: 'box', size: [2, 0.4, 2], at: [0, 0, 0], color: '#808080' }] };
    const picture = { picture: { top: 'art' } };
    const b = setup();
    b.show([{ ...shape('low', { shape: RUG }), traits: picture }, { ...shape('tall', { p: [11, 0, 8] }), traits: picture }, shape('plain', { p: [14, 0, 8] })]);
    assert.equal(b.alone('low'), undefined, 'the body among the others');
    arrive({ width: 200, height: 100 });
    await settle();
    b.frame();
    const parts = (id) => {
      const all = b.alone(id).children.filter((m) => m.isMesh);
      return { quad: all.find((m) => m.name === 'object-picture'), body: all.filter((m) => m.name !== 'object-picture') };
    };
    const low = parts('low');
    assert.ok(low.body.every((m) => !m.visible), 'the grey box is not drawn');
    const box = sizeOf(low.quad);
    const size = box.getSize(new THREE.Vector3());
    assert.ok(near(size.x, 2) && near(size.z, 1), `the picture keeps its shape: ${size.toArray()}`);
    assert.ok(box.min.y > 0.015 && box.max.y < 0.045, 'just over the floor');
    const tall = parts('tall');
    assert.ok(tall.body.every((m) => m.visible));
    assert.ok(sizeOf(tall.quad).min.y > 1, 'over the top face, not in it');
    assert.equal(b.alone('plain'), undefined);
    b.app.ctx.scene.updateMatrixWorld(true);
    assert.equal(b.layer.pick(b.screen(8, 0.03, 8).x, b.screen(8, 0.03, 8).y)?.id, 'low', 'the picture is what one points at');
    // without the picture the body is back
    b.change({ objects: [shape('low', { shape: RUG, rev: 2 })] });
    assert.equal(b.alone('low'), undefined);
    b.layer.dispose();
  } finally {
    document.createElement = createElement;
    globalThis.bitmaps = undefined;
  }
});

// ── batches ─────────────────────────────────────────────────────────────────

test('a burning thing lights the floor it stands on, from its flame; put out, hidden from the players or on a floor not shown it does not', () => {
  const b = setup();
  const TORCH = { kind: 'parts', parts: [
    { kind: 'cyl', r: 0.05, h: 1, at: [0, 0, 0], color: '#553311' },
    { kind: 'cyl', r: 0.1, top: 0, h: 0.4, at: [0, 1, 0], color: '#ffaa33', mat: 'glow' },
  ] };
  const lit = (o, light = {}) => ({ ...shape('t', { shape: TORCH, ...o }), traits: { light: { r: 9, tone: 'fire', on: true, ...light } } });
  const glow = () => b.app.ctx.scene.getObjectByName('lamp-glow');
  /** It fades for a third of a second. */
  const fade = () => { for (let i = 0; i < 30; i++) b.frame(); };
  const kinds = () => b.batchMeshes().map((m) => m.userData.kind).sort();
  b.show([shape('t', { shape: TORCH })]);
  b.frame();
  assert.ok(!b.app.ctx.scene.getObjectByName('lamps'), 'nothing is made for a table without lamps');
  b.show([lit({ p: [8, 0, 8] })]);
  b.frame();
  const at = glow().position;
  assert.ok(near(at.x, 8) && near(at.y, 1.2) && near(at.z, 8), at.toArray().join());
  assert.ok(near(b.app.ctx.scene.getObjectByName('lamp-pool').position.y, 0, 0.05));
  assert.deepEqual(kinds(), ['glow', 'matte']);
  b.show([lit({ p: [8, 0, 8] }, { on: false })]);
  fade();
  assert.ok(!glow());
  assert.deepEqual(kinds(), ['matte'], 'the flame is gone');
  b.show([lit({ p: [8, 0, 8] }, { on: false, tone: 'lamp' })]);
  b.frame();
  assert.deepEqual(kinds(), ['matte'], 'the glass of a lamp is dull');
  b.show([]);
  b.show([lit({ p: [8, 3, 8] })]);
  b.frame();
  assert.ok(glow());
  b.toggle('level:up', false);
  fade();
  assert.ok(!glow());
  b.toggle('level:up', true);
  b.frame();
  assert.ok(glow());
  b.show([]);
  fade();
  assert.ok(!glow());
});

test('a batch per level, material kind and walk; walkable objects lie under their level, the rest under the root group', () => {
  const b = setup();
  b.show([
    shape('a'),
    shape('b', { p: [10, 0, 8] }),
    shape('w', { p: [8, 0, 10], walk: true }),
    shape('u', { p: [8, 3, 8] }),
    shape('l', { p: [10, 0, 10], shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.4, 0.4, 0.4], at: [0, 0, 0], color: '#cccccc', mat: 'glass' }] } }),
  ]);
  const meshes = b.batchMeshes();
  const tag = (m) => `${m.parent.name}|${m.userData.kind}|${m.userData.level}|${m.userData.walk}`;
  assert.deepEqual(meshes.map(tag).sort(), [
    'objects-ground|glass|ground|false', 'objects-ground|matte|ground|false', 'objects-up|matte|up|false', 'objects-walk|matte|ground|true',
  ]);
  const walk = meshes.find((m) => m.userData.walk);
  assert.equal(walk.parent.parent, b.app.ctx.built.levels[0].group, 'ground for the picks');
  const loose = meshes.find((m) => m.userData.kind === 'matte' && m.userData.level === 'ground' && !m.userData.walk);
  assert.equal(loose.parent.parent, b.objects());
  assert.equal(b.objects().parent, b.app.ctx.scene);
  // the upper level's objects hide with it
  const up = meshes.find((m) => m.userData.level === 'up');
  b.toggle('level:up', false);
  assert.equal(shownChain(up), false);
  assert.equal(shownChain(loose), true);
  assert.equal(globalThis.wreckLayer.levels, 1, 'the rubble on it as well');
  b.toggle('level:up', true);
  assert.equal(shownChain(up), true);
});

test('three hundred resting crates are one draw call, and many changes rebuild each batch once per frame', () => {
  const b = setup();
  const list = Array.from({ length: 300 }, (_, i) => shape(`o${i}`, { p: [5 + (i % 20), 0, 5 + Math.floor(i / 20)] }));
  b.show(list);
  assert.equal(b.batchMeshes().length, 1);
  const s0 = b.layer.stats();
  assert.equal(s0.batches, 1);
  b.delta({ objects: list.slice(0, 40).map((v) => ({ ...v, rev: 2, wear: 1 })) });
  b.delta({ objects: list.slice(40, 80).map((v) => ({ ...v, rev: 2, wear: 2 })) });
  b.frame();
  assert.equal(b.layer.stats().rebuilds, s0.rebuilds + 1);
  assert.equal(b.layer.stats().built, s0.built, 'a rebuild builds no shape again');
  assert.equal(b.frame(), false, 'nothing more to do');
});

test('an object that glides leaves its batch and returns to it', () => {
  const b = setup();
  b.show([shape('a'), shape('b', { p: [10, 0, 8] })]);
  const vertsOf = () => b.batchMeshes().reduce((s, m) => s + m.geometry.getAttribute('position').count, 0);
  const both = vertsOf();
  b.delta({ objects: [shape('a', { rev: 2, p: [8, 0, 9] })] });
  assert.ok(b.alone('a'), 'drawn alone while it glides');
  b.app.refloors.length = 0;
  assert.equal(b.frame(0.1), true);
  assert.deepEqual(b.app.refloors, [REFLOOR_NEAR], 'a moving object asks the camera to look at its floor near it');
  assert.equal(vertsOf(), both / 2);
  const mid = b.alone('a').position.z + ORIGIN[2];
  assert.ok(mid > 8 && mid < 9);
  const at = b.layer.poseOf('a');
  assert.ok(at.p[2] > 8 && at.p[2] < 9, 'the pose of a glide in progress');
  b.frame(0.1);
  b.frame(GLIDE_S);
  assert.deepEqual(b.layer.poseOf('a').p, [8, 0, 9]);
  assert.equal(b.layer.poseOf('nothing'), null);
  b.frame();
  assert.equal(b.alone('a'), undefined);
  assert.equal(vertsOf(), both);
  assert.equal(b.frame(), false);
});

test('with reduced motion an object jumps to its new pose without leaving the batch', () => {
  const b = setup({ device: { reducedMotion: true } });
  b.show([shape('a')]);
  b.change({ objects: [shape('a', { rev: 2, p: [8, 0, 9] })] });
  assert.equal(b.alone('a'), undefined);
  const box = new THREE.Box3().setFromBufferAttribute(b.batchMeshes()[0].geometry.getAttribute('position'));
  assert.ok(near(box.min.z + ORIGIN[2], 8.5));
});

test('the ghost batch on the game master\'s page', () => {
  const b = setup({ role: 'gm' });
  b.show([gm(shape('a')), gm(shape('h', { p: [10, 0, 8] }), { hidden: true })]);
  const kinds = () => b.batchMeshes().map((m) => m.userData.kind).sort();
  assert.deepEqual(kinds(), ['ghost', 'matte']);
  const ghost = b.batchMeshes().find((m) => m.userData.kind === 'ghost');
  assert.ok(near(ghost.material.opacity, GHOST_OPACITY) && ghost.material.transparent && !ghost.castShadow);
});

test('wear darkens the colours of the batch', () => {
  const b = setup();
  b.show([shape('a')]);
  const red = () => b.batchMeshes()[0].geometry.getAttribute('color').getX(0);
  const base = red();
  b.change({ objects: [shape('a', { rev: 2, wear: 1 })] });
  assert.ok(near(red(), base * WEAR_DARK[1], 1e-6));
  b.change({ objects: [shape('a', { rev: 3, wear: 2 })] });
  assert.ok(near(red(), base * WEAR_DARK[2], 1e-6));
});

test('a heavy shape has a batch of its own, which a change of a plain object leaves alone', () => {
  const b = setup();
  b.show([shape('crate'), shape('drawing', { p: [10, 0, 10], shape: DRAWING })]);
  const heavy = () => b.batchMeshes().find((m) => m.userData.heavy);
  assert.ok(heavy().geometry.getAttribute('position').count > HEAVY_VERTS);
  assert.equal(b.batchMeshes().length, 2);
  const geometry = heavy().geometry;
  const built = b.layer.stats().built;
  b.change({ objects: [shape('crate', { rev: 2, wear: 2 })] });
  assert.equal(heavy().geometry, geometry, 'the heavy batch was not rebuilt');
  assert.equal(b.layer.stats().built, built);
});

// ── models ──────────────────────────────────────────────────────────────────

const model = (id, asset, since, p) => shape(id, { name: 'Статуя', since, p, shape: { kind: 'model', asset, yaw: 0, height: 2, color: '#888888' } });

test('the page\'s budget for models: past it, model objects are stand-in boxes, in the order of `since`', async () => {
  assert.equal(MODEL_BUDGET_WEAK.draws, 48);
  assert.equal(MODEL_BUDGET_WEAK.triangles, 2 * LIMITS.glbTris.player);
  assert.equal(MODEL_BUDGET.draws, 192);
  assert.equal(MODEL_BUDGET.triangles, 8 * LIMITS.glbTris.player);
  assert.equal(HEAVY_VERTS, 2000);
  globalThis.modelSpecs = { s1: { draws: 30, tris: 1000 }, s2: { draws: 30, tris: 1000 }, s3: { draws: 30, tris: 1000 } };
  const b = setup({ device: { weak: true } });
  b.show([model('m3', 's3', 3000, [12, 0, 8]), model('m1', 's1', 1000, [8, 0, 8]), model('m2', 's2', 2000, [10, 0, 8])]);
  await settle();
  b.frame();
  const isModel = (id) => b.alone(id)?.getObjectByName('model-figure') !== undefined;
  assert.deepEqual(['m1', 'm2', 'm3'].map(isModel), [true, false, false]);
  assert.equal(b.input().hover(b.screen(10, 2, 8)).tip, 'Статуя · упрощено');
  assert.equal(b.input().hover(b.screen(8, 2, 8)).tip, 'Статуя');
  // the oldest goes: the next in the order of `since` takes its place
  b.change({ gone: { objects: ['m1'] } });
  assert.deepEqual(['m2', 'm3'].map(isModel), [true, false]);
  const log = globalThis.modelLog;
  assert.ok(log.includes('release:s1') && log.indexOf('dispose:s1') < log.indexOf('release:s1'), 'the template goes back after the figure made from it');
  assert.ok(!log.includes('release:s2') && !log.includes('release:s3'));
  // the pure rule: in the order of since, the first one that does not fit and everything after it stay boxes
  const cost = (id, since, drawCalls) => ({ id, since, stats: { drawCalls, triangles: 10 } });
  assert.deepEqual([...modelsWithin([cost('c', 3, 1), cost('a', 1, 40), cost('b', 2, 10)], true)], ['a']);
  assert.deepEqual([...modelsWithin([cost('c', 3, 1), cost('a', 1, 40), cost('b', 2, 10)], false)].sort(), ['a', 'b', 'c']);
});

test('a model that fails to load stays its stand-in box and says so', async () => {
  const b = setup();
  b.show([model('m', 'missing', 1000, [8, 0, 8])]);
  await settle();
  b.frame();
  const box = sizeOf(b.alone('m'));
  assert.ok(near(box.max.y - box.min.y, 2) && near(box.max.x - box.min.x, 1.2));
  assert.equal(b.input().hover(b.screen(8, 2, 8)).tip, 'Статуя · модель не загрузилась');
});

test('a model drawn as a model is a ghost on the game master\'s page while hidden, darkened while worn, and itself again after', async () => {
  globalThis.modelSpecs = { s: { draws: 2, tris: 500 } };
  const b = setup({ role: 'gm' });
  const statue = (extra) => gm(model('m', 's', 1000, [8, 0, 8]), extra);
  b.show([statue({ hidden: true })]);
  await settle();
  b.frame();
  const mesh = () => b.alone('m').getObjectByName('model-figure');
  const own = mesh().userData.own;
  const ghost = mesh().material;
  assert.notEqual(ghost, own, 'a copy: the template\'s material stays as it is');
  assert.ok(ghost.transparent && near(ghost.opacity, GHOST_OPACITY) && ghost.depthWrite === false);
  assert.equal(mesh().castShadow, false);
  assert.ok(!own.transparent && near(own.opacity, 1));
  let freed = false;
  ghost.addEventListener('dispose', () => (freed = true));
  b.change({ objects: [statue({ rev: 2, hidden: false, wear: 2 })] });
  assert.equal(freed, true, 'the copy of the old look is freed');
  const worn = mesh().material;
  assert.notEqual(worn, own);
  assert.ok(near(worn.color.r, own.color.r * WEAR_DARK[2], 1e-6) && !worn.transparent);
  assert.equal(mesh().castShadow, true);
  b.change({ objects: [statue({ rev: 3, wear: 0 })] });
  assert.equal(mesh().material, own);
  assert.equal(mesh().castShadow, true);
  // a player's page draws a worn model darkened too
  const p = setup();
  p.show([model('m', 's', 1000, [8, 0, 8])].map((v) => ({ ...v, wear: 1 })));
  await settle();
  p.frame();
  const pm = p.alone('m').getObjectByName('model-figure');
  assert.ok(near(pm.material.color.r, pm.userData.own.color.r * WEAR_DARK[1], 1e-6));
});

// ── scene pieces ────────────────────────────────────────────────────────────

test('a piece is lifted when its record moves it and settled when the record goes', () => {
  const b = setup();
  const { pieces } = b.app.ctx;
  b.show([piece('bar')]);
  assert.equal(pieces.state('bar'), 'merged', 'an untouched record changes nothing');
  b.change({ objects: [piece('bar', { rev: 2, p: [0.5, 0, 0] })] });
  assert.equal(pieces.state('bar'), 'lifted');
  const lifted = pieces.lift('bar');
  const base = pieces.get('bar').pivot.x - ORIGIN[0];
  assert.ok(near(lifted.group.position.x, base + 0.5));
  b.change({ gone: { objects: ['bar'] } });
  assert.equal(pieces.state('bar'), 'merged');
});

test('a record that does not fit its side changes nothing on the scene', () => {
  const b = setup();
  const { pieces } = b.app.ctx;
  const side = b.side('room-wall-1');
  const level = b.app.ctx.built.levels[0].group;
  const dump = () => {
    const out = [];
    level.traverse((m) => m.isMesh && out.push(Array.from(m.geometry.getAttribute('position').array)));
    return out;
  };
  const before = dump();
  b.show([piece('room-wall-1', { body: { kind: 'piece', frame: [side.frame[0] + 1, side.frame[1], side.frame[2]] }, wear: 2 })]);
  assert.equal(pieces.state('room-wall-1'), 'merged');
  assert.deepEqual(dump(), before);
  // the same record with the right frame is drawn
  b.change({ objects: [piece('room-wall-1', { rev: 2, body: { kind: 'piece', frame: side.frame }, wear: 2 })] });
  assert.equal(pieces.state('room-wall-1'), 'lifted');
});

test('a damaged side is lifted as two groups and keeps its upper band under the cutaway, with darkened copies of the materials', () => {
  const b = setup();
  const { pieces } = b.app.ctx;
  const side = b.side('room-wall-1');
  const colour = side.outer.color.getHex();
  b.show([piece('room-wall-1', { body: { kind: 'piece', frame: side.frame }, wear: 1 })]);
  const lifted = pieces.lift('room-wall-1');
  assert.ok(lifted.upper);
  assert.equal(lifted.upper.parent, side.upper, 'the cutaway switches the upper band');
  const mats = [];
  for (const g of [lifted.group, lifted.upper]) g.traverse((m) => m.isMesh && mats.push(m.material));
  assert.ok(mats.length > 0);
  for (const m of mats) assert.ok(m !== side.outer && m !== side.inner && m !== side.trim, 'cloned');
  assert.equal(side.outer.color.getHex(), colour, 'the shared material stays as it is');
  side.upper.visible = false;
  assert.equal(shownChain(lifted.upper.children[0]), false);
});

test('an absent piece is hidden; a gone one on the game master\'s page too, and a hidden one is a ghost there', () => {
  const p = setup();
  p.show([{ view: 'absent', rev: 1, id: 'bar', body: { kind: 'piece' } }]);
  assert.equal(p.app.ctx.pieces.state('bar'), 'hidden');

  const g = setup({ role: 'gm' });
  g.show([gm(piece('bar'), { hidden: true }), gm(piece('room-wall-1', { body: { kind: 'piece' } }), { gone: true })]);
  assert.equal(g.app.ctx.pieces.state('bar'), 'lifted');
  assert.equal(g.app.ctx.pieces.state('room-wall-1'), 'hidden');
  const lifted = g.app.ctx.pieces.lift('bar');
  lifted.group.traverse((m) => {
    if (!m.isMesh) return;
    assert.ok(m.material.transparent && near(m.material.opacity, GHOST_OPACITY));
    assert.equal(m.castShadow, false);
  });
});

test('a destroyed object without pieces leaves its batch and draws its mark on the floor', () => {
  const b = setup();
  b.show([shape('a'), shape('b', { p: [10, 0, 8] })]);
  b.change({ objects: [shape('a', { rev: 2, wreck: { at: Date.now() - 1000, colors: ['#808080'], pieces: [] } })] });
  const mark = b.app.ctx.scene.getObjectByName('object-mark-a');
  assert.ok(mark);
  assert.ok(near(mark.material.opacity, 0.6));
  const box = sizeOf(mark);
  assert.ok(near(box.min.y, 0.02) && near(box.max.y, 0.02));
  assert.ok(near(box.min.x, 7.5) && near(box.max.x, 8.5));
  assert.equal(b.batchMeshes()[0].geometry.getAttribute('position').count, 36, 'only b is left in the batch');
  b.change({ objects: [shape('a', { rev: 3 })] });
  assert.equal(b.app.ctx.scene.getObjectByName('object-mark-a'), undefined);
});

test('a destroyed piece is hidden instead of lifted', () => {
  const b = setup();
  b.show([piece('bar', { wreck: { at: Date.now() - 1000, colors: [], pieces: [] } })]);
  assert.equal(b.app.ctx.pieces.state('bar'), 'hidden');
  assert.ok(b.app.ctx.scene.getObjectByName('object-mark-bar'));
});

// ── picking and selection ───────────────────────────────────────────────────

test('a small shared Core has a screen-sized hit area and is selected before its holder figure', () => {
  const b = setup({ chars: [charCard('owner', 'Боря')], tokens: [token('holder', 'owner', { p: [8, 0, 8] })] });
  const ball = { kind: 'parts', parts: [{ kind: 'sphere', r: 0.08, at: [0, 0.08, 0], color: '#8800cc' }] };
  b.show([shape('core', { shape: ball, memo: { marks: 0, past: [] }, carrier: { kind: 'token', id: 'holder', offset: [0, -0.08, 0], ry: 0 } })]);
  b.store.select('holder');
  const point = b.layer.boxOf('core').getCenter(new THREE.Vector3());
  const center = b.screen(point.x, point.y, point.z);
  const p = { x: center.x + 8, y: center.y };
  assert.equal(b.layer.pick(p.x, p.y)?.id, 'core');
  const priority = b.inputs.find((e) => e.order === 110);
  assert.ok(priority);
  assert.equal(priority.handler.click(p), true);
  assert.equal(b.layer.selected(), 'core');
  assert.equal(b.store.selection(), null, 'the Core, not the larger holder selection volume, takes the click');
});

test('a thing in the hand on a hidden level takes no click', () => {
  const b = setup({ chars: [charCard('owner', 'Боря')], tokens: [token('holder', 'owner', { p: [8, 3, 8] })] });
  const ball = { kind: 'parts', parts: [{ kind: 'sphere', r: 0.08, at: [0, 0.08, 0], color: '#8800cc' }] };
  b.show([shape('core', { shape: ball, p: [8, 4, 8], memo: { marks: 0, past: [] }, carrier: { kind: 'token', id: 'holder', offset: [0, 1, 0], ry: 0 } })]);
  const at = b.layer.boxOf('core').getCenter(new THREE.Vector3());
  const p = b.screen(at.x, at.y, at.z);
  assert.equal(b.layer.pick(p.x + 6, p.y)?.id, 'core');
  b.toggle('level:up', false);
  assert.equal(b.layer.pick(p.x + 6, p.y), null);
});

test('a thing in the hand of a figurine an effect has made invisible goes with it, and comes back', (t) => {
  t.after(() => delete globalThis.figures);
  const body = { visible: true };
  globalThis.figures = { manager: { rigHand: () => null, isCard: () => false,
    handle: () => ({ alive: true, feet: (out) => out.set(8, 0, 8), up: (out) => out.set(0, 1, 0), facing: () => 0, drawn: () => body }) } };
  const b = setup({ chars: [charCard('owner', 'Боря')], tokens: [token('holder', 'owner', { p: [8, 0, 8] })] });
  b.show([shape('core', { p: [8, 1, 8], carrier: { kind: 'token', id: 'holder', offset: [0, 1, 0], ry: 0 } }), shape('lies', { p: [4, 0, 8] })]);
  const drawn = () => b.batchMeshes().reduce((n, m) => n + m.geometry.getAttribute('position').count, 0) / 36 + (b.app.ctx.scene.getObjectByName('object-core') ? 1 : 0);
  const at = b.layer.boxOf('core').getCenter(new THREE.Vector3());
  const p = b.screen(at.x, at.y, at.z);
  assert.deepEqual([drawn(), b.layer.pick(p.x, p.y)?.id], [2, 'core']);
  body.visible = false;
  assert.equal(b.frame(), true);
  assert.deepEqual([drawn(), b.layer.pick(p.x, p.y)?.id ?? null], [1, null]);
  assert.equal(b.frame(), true, 'frames go on until it is back');
  body.visible = true;
  b.frame();
  assert.deepEqual([drawn(), b.layer.pick(p.x, p.y)?.id], [2, 'core']);
});

test('a figurine that carries nothing redraws no shadow map; one with a thing in its hand, the moving one alone', () => {
  const b = setup({ chars: [charCard('owner', 'Боря')], tokens: [token('holder', 'owner', { p: [8, 0, 8] }), token('empty', 'owner', { p: [4, 0, 8] })] });
  b.show([shape('core', { carrier: { kind: 'token', id: 'holder', offset: [0, 1, 0], ry: 0 } })]);
  let whole = 0;
  let moving = 0;
  b.app.ctx.markDirty = () => (whole += 1);
  b.app.ctx.markShadows = () => (moving += 1);
  b.layer.tokensMoved(['empty']);
  assert.deepEqual([whole, moving], [0, 0]);
  b.layer.tokensMoved(['holder']);
  assert.deepEqual([whole, moving], [0, 1]);
});

test('a change that draws nothing asks for nothing: a new name, the head of the scene; what moved alone asks for the moving map', () => {
  const b = setup();
  b.show([shape('a'), shape('b', { p: [10, 0, 8] })]);
  const asked = { markDirty: 0, markShadows: 0, redraw: 0 };
  for (const k of Object.keys(asked)) b.app.ctx[k] = () => (asked[k] += 1);
  const rebuilds = b.layer.stats().rebuilds;
  b.delta({ objects: [shape('a', { rev: 2, name: 'Сундук' })] });
  b.delta({ env: { block: false, undo: null, redo: null } });
  assert.equal(b.frame(), false);
  assert.deepEqual([asked, b.layer.stats().rebuilds], [{ markDirty: 0, markShadows: 0, redraw: 0 }, rebuilds]);
  b.delta({ objects: [shape('a', { rev: 3, p: [8, 0, 9] })] });
  assert.ok(asked.markShadows > 0, 'it left its batch and is drawn alone');
  assert.equal(asked.markDirty, 0, 'the shadows of the scene stay as they are');
});

test('a change of one thing looks at it and at what rides on it, and one that left is taken away', () => {
  const b = setup();
  b.show([shape('table'), shape('lid', { carrier: { kind: 'object', id: 'table', offset: [0, 1, 0], ry: 0 } }), shape('far', { p: [20, 0, 8] })]);
  const looked = [];
  const read = b.table.store.object;
  b.table.store.object = (id) => (looked.push(id), read(id));
  b.delta({ objects: [shape('table', { rev: 2, p: [9, 0, 8] })] });
  b.table.store.object = read;
  assert.ok(looked.includes('table') && looked.includes('lid') && !looked.includes('far'), looked.join());
  for (let i = 0; i < 4; i++) b.frame(GLIDE_S);
  assert.deepEqual(b.layer.poseOf('table').p, [9, 0, 8]);
  b.change({ gone: { objects: ['far'] } });
  assert.equal(b.layer.poseOf('far'), null);
  assert.ok(b.layer.poseOf('lid'), 'the rest stay');
});

test('one event of the pointer casts one ray, however many handlers ask of it', () => {
  const b = setup();
  b.show([shape('a')]);
  const p = { ...b.screen(8, 1, 8) };
  const first = b.layer.pickOf(p);
  assert.equal(first.id, 'a');
  assert.equal(b.layer.pickOf(p), first, 'the same answer, not another ray');
  assert.notEqual(b.layer.pickOf({ ...p }), first, 'the next event asks anew');
});

test('picking by the ranges of a batch, the props of the scene file, and a click on nothing', () => {
  const b = setup();
  b.show([shape('a'), shape('b', { p: [10, 0, 8], name: 'Бочка', wear: 1 })]);
  assert.equal(b.layer.pick(b.screen(10, 1, 8).x, b.screen(10, 1, 8).y).id, 'b');
  assert.equal(b.layer.pick(b.screen(8, 1, 8).x, b.screen(8, 1, 8).y).id, 'a');
  assert.deepEqual(b.input().hover(b.screen(10, 1, 8)), { tip: 'Бочка · повреждено', cursor: 'pointer' });
  // the bar counter of the file, merged, without a record
  const bar = b.app.ctx.pieces.get('bar').parts[0].box;
  const top = b.screen((bar.min.x + bar.max.x) / 2, bar.max.y, (bar.min.z + bar.max.z) / 2);
  assert.equal(b.layer.pick(top.x, top.y).id, 'bar');
  assert.deepEqual(b.input().hover(top), { tip: 'Стойка', cursor: 'pointer' });
  // a wall is not picked by a click
  const side = b.side('room-wall-0');
  const wall = side.origin.clone().add(new THREE.Vector3(Math.cos(side.ry) * 2, 0.5, -Math.sin(side.ry) * 2));
  const onWall = b.screen(wall.x, wall.y, wall.z);
  assert.equal(b.layer.pick(onWall.x, onWall.y), null);
  // a click selects; a click on nothing clears the selection and goes on
  const seen = [];
  b.layer.onSelect((id) => seen.push(id));
  assert.equal(b.input().click(b.screen(8, 1, 8)), true);
  assert.equal(b.layer.selected(), 'a');
  assert.equal(b.input().click(b.screen(14, 0, 14)), false);
  assert.equal(b.layer.selected(), null);
  assert.deepEqual(seen, ['a', null]);
});

test('debris under the pointer is picked while the floor lies under it, at the point of the floor, and an object in front wins', () => {
  const b = setup();
  b.show([shape('a', { wreck: { at: Date.now() - 1000, colors: ['#808080'], pieces: [] } }), shape('b', { p: [10, 0, 8] })]);
  const at = b.screen(0, 0, -1.5);
  const floor = b.app.ctx.pickFace(at.x, at.y);
  assert.ok(floor && near(floor.point.y, 0, 1e-3), 'the floor is under the pointer');
  assert.equal(b.layer.pick(at.x, at.y), null, 'a bare floor picks nothing');
  const asked = [];
  globalThis.wreckPick = (ray) => {
    asked.push(ray.origin.clone());
    return 'a';
  };
  const hit = b.layer.pick(at.x, at.y);
  assert.equal(hit.id, 'a');
  assert.ok(near(hit.point.x, 0, 1e-3) && near(hit.point.y, 0, 1e-3) && near(hit.point.z, -1.5, 1e-3), 'a point on the floor, not the camera');
  assert.equal(b.input().click(at), true);
  assert.equal(b.layer.selected(), 'a');
  const n = asked.length;
  assert.equal(b.layer.pick(b.screen(10, 1, 8).x, b.screen(10, 1, 8).y).id, 'b');
  assert.equal(asked.length, n, 'the debris is not asked under an object');
});

test('a destroyed object cannot be picked; the game master\'s tip says « · скрыт»', () => {
  const b = setup({ role: 'gm' });
  b.show([gm(shape('a'), { hidden: true }), gm(shape('d', { p: [10, 0, 8], wreck: { at: 0, colors: [], pieces: [] } }))]);
  const a = b.screen(8, 1, 8);
  assert.equal(b.input().hover(a).tip, 'Ящик · скрыт');
  assert.equal(b.layer.pick(b.screen(10, 1, 8).x, b.screen(10, 1, 8).y), null);
});

test('selecting an object drops the figurine\'s selection and the other way round; Escape drops the object', () => {
  const b = setup({ chars: [charCard('c1', 'Боря')], tokens: [token('t1', 'c1', { p: [12, 0, 12] })] });
  b.show([shape('a')]);
  b.store.select('t1');
  b.layer.select('a');
  assert.equal(b.store.selection(), null);
  assert.equal(b.layer.selected(), 'a');
  b.store.select('t1');
  assert.equal(b.layer.selected(), null);
  b.store.select(null);
  b.layer.select('a');
  assert.equal(b.app.key('Escape'), true);
  assert.equal(b.layer.selected(), null);
  assert.equal(b.app.key('Escape'), false, 'nothing selected: Escape goes on');
  b.layer.select('nothing');
  assert.equal(b.layer.selected(), null, 'only what the page holds');
});

test('the game master\'s page outlines the selected object', () => {
  const b = setup({ role: 'gm' });
  b.show([gm(shape('a'))]);
  b.layer.select('a');
  const outline = b.app.ctx.scene.getObjectByName('objects-outline');
  assert.ok(outline);
  assert.ok(near(outline.box.min.x, 7.5) && near(outline.box.max.y, 1));
  b.layer.select(null);
  assert.equal(b.app.ctx.scene.getObjectByName('objects-outline'), undefined);
});

// ── the ring of a turn ──────────────────────────────────────────────────────

// ── footprints, boxes, ghosts, focus ─────────────────────────────────

test('footprint, boxOf, ghost, focus and setExtra', () => {
  const b = setup();
  b.show([shape('a')]);
  const foot = b.layer.footprint('a');
  assert.ok(foot.length >= 1 && foot[0].id === 'a');
  assert.ok(b.layer.footprint('bar').length >= 1, 'a piece of the build without a record blocks by its parts');
  assert.deepEqual(b.layer.footprint('room-floor'), []);
  const box = b.layer.boxOf('a');
  assert.ok(near(box.min.x, 7.5) && near(box.max.y, 1));
  assert.ok(b.layer.boxOf('bar').equals(b.app.ctx.pieces.get('bar').box));
  assert.equal(b.layer.boxOf('nothing'), null);
  const ghost = b.layer.ghost({ kind: 'shape', shape: CRATE });
  const meshes = [];
  ghost.object.traverse((m) => m.isMesh && meshes.push(m));
  assert.ok(meshes.length > 0 && meshes.every((m) => m.material.transparent && near(m.material.opacity, GHOST_OPACITY)));
  ghost.dispose();
  b.layer.focus('a');
  assert.ok(b.app.levels.length === 1 && near(b.app.levels[0], 0));
  assert.deepEqual(b.app.flights.at(-1).target, [8, 0, 8]);
  const refreshed = globalThis.objectCard.refreshed;
  const fn = () => 'x';
  b.layer.setExtra(fn);
  assert.equal(extraOf(b.layer), fn);
  assert.equal(globalThis.objectCard.refreshed, refreshed + 1);
});

// ── what stands still, for the physics ──────────────────────────────────────

test('staticNear: nothing players cannot see with hidden false, nothing of what `without` names, and the scenery', () => {
  const b = setup({ role: 'gm' });
  b.show([gm(shape('a')), gm(shape('h', { p: [10, 0, 8] }), { hidden: true }), gm(piece('bar', { p: [0, 0, 0.2] }), { hidden: true })]);
  const L = b.layer;
  const barBox = above(L.boxOf('bar'));
  assert.equal(L.staticNear(above(crateBox(10, 8)), { hidden: false }).length, 0, 'a hidden object');
  assert.ok(L.staticNear(above(crateBox(10, 8)), { hidden: true }).length > 0);
  assert.equal(L.staticNear(barBox, { hidden: false }).length, 0, 'a hidden lifted piece');
  assert.ok(L.staticNear(barBox, { hidden: true }).length > 0);
  // batched
  assert.ok(L.staticNear(above(crateBox(8, 8)), { hidden: false }).length > 0);
  assert.equal(L.staticNear(above(crateBox(8, 8)), { hidden: false, without: ['a'] }).length, 0);
  // lifted
  assert.equal(L.staticNear(barBox, { hidden: true, without: ['bar'] }).length, 0);
  // the scenery is in
  const tris = L.staticNear(above(sizeOf(b.app.ctx.built.scenery)), { hidden: false });
  assert.ok(tris.length > 0 && tris.length % 9 === 0);
});

test('staticNear leaves out an object named in `without` while it is drawn alone, and a merged piece of the file', () => {
  const b = setup();
  b.show([shape('a'), piece('bar')]);
  b.delta({ objects: [shape('a', { rev: 2, p: [8, 0, 8.5] })] });
  assert.ok(b.alone('a'));
  const box = above(new THREE.Box3(new THREE.Vector3(7.4, 0, 7.4), new THREE.Vector3(8.6, 1, 9.1)));
  assert.ok(b.layer.staticNear(box, { hidden: false }).length > 0);
  assert.equal(b.layer.staticNear(box, { hidden: false, without: ['a'] }).length, 0);
  assert.equal(b.app.ctx.pieces.state('bar'), 'merged');
  const barBox = above(b.app.ctx.pieces.get('bar').box);
  assert.ok(b.layer.staticNear(barBox, { hidden: false }).length > 0);
  assert.equal(b.layer.staticNear(barBox, { hidden: false, without: ['bar'] }).length, 0);
});

test('staticNear on the game master\'s page counts a hidden piece with hidden true where it stands as lifted, and leaves it out with hidden false', () => {
  const b = setup({ role: 'gm' });
  const { pieces } = b.app.ctx;
  b.show([gm(piece('bar', { p: [0, 0, 0.2], ry: Math.PI / 6 }), { hidden: true })]);
  const L = b.layer;
  const box = pieces.get('bar').box.clone().expandByScalar(0.6);
  box.min.y = 0.1;
  assert.equal(pieces.state('bar'), 'lifted');
  const seen = L.staticNear(box, { hidden: true });
  assert.ok(seen.length > 0);
  const where = new THREE.Box3().setFromArray(seen);
  const lifted = new THREE.Box3().setFromObject(pieces.lift('bar').group).expandByScalar(1e-6);
  assert.ok(lifted.containsBox(where), 'within the lifted piece');
  assert.ok(!pieces.get('bar').box.clone().expandByScalar(1e-6).containsBox(where), 'moved and turned, not where the scene file built it');
  assert.equal(L.staticNear(box, { hidden: false }).length, 0);
  assert.equal(L.staticNear(box, { hidden: true, without: ['bar'] }).length, 0);
});

test('looseNear passes on what the wreck layer answers', () => {
  const b = setup();
  b.show([]);
  const answer = [{ id: 'a', i: 2, piece: { p: [1, 0, 1] } }];
  globalThis.wreckNear = answer;
  const box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 2, 2));
  assert.equal(b.layer.looseNear(box, { hidden: false }), answer);
  assert.deepEqual(globalThis.wreckLayer.asked.at(-1), { hidden: false });
});

test('with ?debug the page has window.__objects, and dispose takes it away', () => {
  const b = setup({ debug: true });
  b.show([shape('a')]);
  assert.equal(globalThis.__objects.layer, b.layer);
  assert.equal(globalThis.__objects.stats().batches, 1);
  b.layer.dispose();
  assert.equal(globalThis.__objects, undefined);
});

// ── states of objects ───────────────────────────────────────────────────────

const { MECH } = await import('../../../shared/objects/mech.ts');
const SWING = { kind: 'door', hinge: [0, 0], angle: Math.PI / 2 };
const turnOf = (group) => {
  const e = new THREE.Euler().setFromQuaternion(group.quaternion, 'YXZ');
  return e.y;
};

/** Runs `fn` with the page's server clock at the moment `at()` gives, then puts the clock back. */
function onClock(b, fn) {
  const clock = b.table.clock;
  const was = clock.now;
  let t = 0;
  clock.now = () => t;
  try {
    fn((ms) => {
      t = ms;
    });
  } finally {
    clock.now = was;
  }
}

test('a door piece swings from the moment the server stamped, holds open, and goes back into the merged mesh once closed', () => {
  const b = setup();
  const { pieces } = b.app.ctx;
  onClock(b, (at) => {
    at(10_000);
    b.show([piece('bar', { mech: SWING, state: { v: 'closed', from: 'closed', since: 1000 } })]);
    assert.equal(pieces.state('bar'), 'merged', 'closed as built');
    b.change({ objects: [piece('bar', { rev: 2, mech: SWING, state: { v: 'open', from: 'closed', since: 10_300 } })] });
    assert.equal(pieces.state('bar'), 'lifted', 'it leaves the merged mesh to play');
    const group = pieces.lift('bar').group;
    assert.ok(Math.abs(turnOf(group)) < 1e-6, 'nothing moves before the moment');
    assert.equal(b.frame(), true);
    at(10_300 + MECH.DOOR_MS / 2);
    assert.equal(b.frame(), true);
    const mid = turnOf(group);
    assert.ok(mid > 0.1 && mid < Math.PI / 2 - 0.1, String(mid));
    at(60_000);
    b.frame();
    assert.ok(Math.abs(turnOf(group) - Math.PI / 2) < 1e-6);
    assert.equal(b.frame(), false, 'the animation is over: no more frames asked');
    assert.equal(pieces.state('bar'), 'lifted', 'it stays open');
    b.change({ objects: [piece('bar', { rev: 3, mech: SWING, state: { v: 'closed', from: 'open', since: 60_300 } })] });
    at(70_000);
    b.frame();
    assert.equal(pieces.state('bar'), 'merged', 'closed again, back in the merged mesh');
  });
});

test('a page that joins late draws the end state at once, without playing it', () => {
  const b = setup();
  const { pieces } = b.app.ctx;
  onClock(b, (at) => {
    at(500_000);
    b.show([piece('bar', { mech: SWING, state: { v: 'open', from: 'closed', since: 1000 } })]);
    assert.equal(pieces.state('bar'), 'lifted');
    assert.ok(Math.abs(turnOf(pieces.lift('bar').group) - Math.PI / 2) < 1e-6);
    assert.equal(b.frame(), false);
  });
});

test('a door drawn as a shape plays alone and goes back to its batch turned about its hinge; reduced motion jumps there', () => {
  for (const reducedMotion of [false, true]) {
    const b = setup({ device: { reducedMotion } });
    onClock(b, (at) => {
      at(10_000);
      const mech = { kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 };
      b.show([shape('d', { mech, state: { v: 'closed', from: 'closed', since: 0 } })]);
      assert.equal(b.alone('d'), undefined);
      b.change({ objects: [shape('d', { rev: 2, mech, state: { v: 'open', from: 'closed', since: 10_300 } })] });
      if (reducedMotion) assert.equal(b.alone('d'), undefined, 'no animation with reduced motion');
      else assert.ok(b.alone('d'), 'drawn alone while it plays');
      at(20_000);
      b.frame();
      assert.equal(b.alone('d'), undefined, 'back in its batch');
      const box = b.layer.boxOf('d');
      // the crate at [8, 0, 8] turned a quarter about its west edge: its middle is now half a metre west and north
      assert.ok(near((box.min.x + box.max.x) / 2, 7.5) && near((box.min.z + box.max.z) / 2, 7.5), JSON.stringify(box));
    });
  }
});

// ── timed moves ─────────────────────────────────────────────────────────────

const { poseAt } = await import('../../../shared/objects/motion.ts');
/** The crate's move east by four metres, stamped at 10 300 for two seconds. */
const MOVE = { from: { p: [8, 0, 8], ry: 0 }, to: { p: [12, 0, 8], ry: 0.5 }, t0: 10_300, dur: 2000, curve: 'ease' };
/** World x, z and turn of an object drawn alone. */
const aloneAt = (b, id) => {
  const g = b.alone(id);
  return g ? { x: g.position.x + ORIGIN[0], z: g.position.z + ORIGIN[2], ry: turnOf(g) } : null;
};

test('a timed move plays on the server clock: alone and asking for frames while it runs, back in its batch at its end', () => {
  const b = setup();
  onClock(b, (at) => {
    at(10_000);
    b.show([shape('a')]);
    b.change({ objects: [shape('a', { rev: 2, p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE })] });
    assert.ok(b.alone('a'), 'it leaves its batch for the move');
    assert.deepEqual(aloneAt(b, 'a'), { x: 8, z: 8, ry: 0 }, 'it waits at the start for the stamped moment: no glide to the end');
    for (const t of [10_300, 10_800, 11_300, 11_900]) {
      at(t);
      assert.equal(b.frame(), true, `a frame at ${t}`);
      const want = poseAt({ p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE }, t);
      const got = aloneAt(b, 'a');
      assert.ok(Math.hypot(got.x - want.p[0], got.z - want.p[2]) < 1e-6 && near(got.ry, want.ry), `${t}: ${JSON.stringify([got, want])}`);
      assert.deepEqual(b.layer.poseOf('a'), want);
    }
    at(12_300);
    b.frame();
    assert.equal(b.alone('a'), undefined, 'back in its batch');
    assert.equal(b.frame(), false, 'no frame once it stands');
    assert.deepEqual(b.layer.poseOf('a'), { p: MOVE.to.p, ry: MOVE.to.ry });
  });
});

test('a timed move that comes while a glide runs replaces it: every page draws the same pose of the shared clock', () => {
  const b = setup();
  onClock(b, (at) => {
    at(10_000);
    b.show([shape('a', { p: [8, 0, 6] })]);
    // a glide to a new pose starts (a hand-over), and no frame finishes it (a page in the background)
    b.delta({ objects: [shape('a', { rev: 2, p: MOVE.from.p })] });
    b.change({ objects: [shape('a', { rev: 3, p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE })] });
    at(10_800);
    b.frame(0.01);
    assert.deepEqual(b.layer.poseOf('a'), poseAt({ p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE }, 10_800), 'the move, not the rest of the glide');
  });
});

test('a timed move is game state, not decoration: it plays with decorative animation and every effect setting off', () => {
  // L4: object motions ask for frames only while they run, at any quality
  const b = setup({ state: { motion: false, quality: false } });
  onClock(b, (at) => {
    at(10_000);
    b.show([shape('a')]);
    b.frame();
    assert.equal(b.frame(), false, 'idle: no frame');
    b.change({ objects: [shape('a', { rev: 2, p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE })] });
    for (const t of [10_300, 11_000, 12_000]) {
      at(t);
      assert.equal(b.frame(), true, `a frame at ${t}`);
    }
    at(12_300);
    b.frame();
    assert.equal(b.frame(), false, 'no frame once it stands');
    assert.deepEqual(b.layer.poseOf('a'), { p: MOVE.to.p, ry: MOVE.to.ry });
  });
});

test('three pages sampling the same server moment draw the move within a centimetre, whatever their local clocks', () => {
  const pages = [setup(), setup({ role: 'gm' }), setup()];
  // each page's local clock runs at its own offset and its table.clock turns it into the server's; the bench shares
  // one clock object between benches, so it is pointed at the page being driven
  const offsets = [0, 4_321, -987];
  const clock = pages[0].table.clock;
  const was = clock.now;
  const drive = (i, server) => {
    const local = server + offsets[i];
    clock.now = () => local - offsets[i];
  };
  try {
    const views = [shape('a', { rev: 2, p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE })];
    pages.forEach((b, i) => {
      drive(i, 10_000);
      b.show([shape('a')]);
      b.change({ objects: i === 1 ? views.map((v) => gm(v)) : views });
    });
    for (let t = 10_000; t <= 12_600; t += 100) {
      const drawn = pages.map((b, i) => {
        drive(i, t);
        b.frame();
        return b.layer.poseOf('a');
      });
      const want = poseAt({ p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE }, t);
      for (const p of drawn) {
        assert.ok(Math.hypot(p.p[0] - want.p[0], p.p[1] - want.p[1], p.p[2] - want.p[2]) < 0.01, `${t}: ${JSON.stringify(drawn)}`);
      }
    }
  } finally {
    clock.now = was;
  }
});

test('a page that joins after a move draws its end at once and asks for no frame; reduced motion jumps to the end', () => {
  const late = setup();
  onClock(late, (at) => {
    at(500_000);
    late.show([shape('a', { p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE })]);
    assert.equal(late.alone('a'), undefined);
    assert.deepEqual(late.layer.poseOf('a'), { p: MOVE.to.p, ry: MOVE.to.ry });
    assert.equal(late.frame(), false);
  });
  const still = setup({ device: { reducedMotion: true } });
  onClock(still, (at) => {
    at(10_000);
    still.show([shape('a')]);
    still.change({ objects: [shape('a', { rev: 2, p: MOVE.to.p, ry: MOVE.to.ry, motion: MOVE })] });
    assert.equal(still.alone('a'), undefined);
    assert.deepEqual(still.layer.poseOf('a'), { p: MOVE.to.p, ry: MOVE.to.ry });
    assert.equal(still.frame(), false);
  });
});

test('a piece goes to a stop lifted, and settles back into the merged mesh when a move brings it home', () => {
  const b = setup();
  const { pieces } = b.app.ctx;
  const STOPS = [{ id: 'home', label: 'Дом', p: [0, 0, 0], ry: 0 }, { id: 'far', label: 'Даль', p: [0, 0, -3], ry: 0 }];
  onClock(b, (at) => {
    at(10_000);
    b.show([piece('bar', { stops: STOPS })]);
    assert.equal(pieces.state('bar'), 'merged');
    const out = { from: { p: [0, 0, 0], ry: 0 }, to: { p: [0, 0, -3], ry: 0 }, t0: 10_300, dur: 1000, curve: 'linear' };
    b.change({ objects: [piece('bar', { rev: 2, stops: STOPS, p: [0, 0, -3], motion: out })] });
    assert.equal(pieces.state('bar'), 'lifted', 'it leaves the merged mesh to move');
    const group = pieces.lift('bar').group;
    const z0 = group.position.z;
    at(10_800);
    assert.equal(b.frame(), true);
    assert.ok(near(group.position.z, z0 - 1.5), String(group.position.z - z0));
    at(20_000);
    b.frame();
    assert.ok(near(group.position.z, z0 - 3));
    assert.equal(b.frame(), false);
    const home = { from: { p: [0, 0, -3], ry: 0 }, to: { p: [0, 0, 0], ry: 0 }, t0: 20_300, dur: 1000, curve: 'ease' };
    b.change({ objects: [piece('bar', { rev: 3, stops: STOPS, p: [0, 0, 0], motion: home })] });
    assert.equal(pieces.state('bar'), 'lifted', 'it stays lifted on its way home');
    at(20_800);
    assert.equal(b.frame(), true);
    assert.ok(near(group.position.z, z0 - 1.5));
    at(30_000);
    b.frame();
    assert.equal(pieces.state('bar'), 'merged', 'home: back in the merged mesh');
    assert.equal(b.frame(), false);
  });
});

test('a piece hidden, removed, destroyed or orphaned mid-move, or a door mid-swing, stops asking for frames at once', () => {
  const STOPS = [{ id: 'home', label: 'Дом', p: [0, 0, 0], ry: 0 }, { id: 'far', label: 'Даль', p: [0, 0, -3], ry: 0 }];
  const out = { from: { p: [0, 0, 0], ry: 0 }, to: { p: [0, 0, -3], ry: 0 }, t0: 10_300, dur: 5000, curve: 'linear' };
  const moving = (o = {}) => piece('bar', { rev: 2, stops: STOPS, p: [0, 0, -3], motion: out, ...o });
  const swinging = (o = {}) => piece('bar', { rev: 2, mech: SWING, state: { v: 'open', from: 'closed', since: 10_300 }, ...o });
  const ends = [
    ['absent', (v) => ({ view: 'absent', rev: 3, id: 'bar', body: v.body })],
    ['destroyed', (v) => ({ ...v, rev: 3, wreck: { at: 10_400, colors: [], pieces: [] } })],
    ['orphaned', (v) => ({ ...v, rev: 3, body: { kind: 'piece', frame: [9, 9, 9] } })],
  ];
  for (const [what, start] of [['moving', moving], ['swinging', swinging]]) {
    for (const [how, end] of ends) {
      const b = setup();
      onClock(b, (at) => {
        at(10_000);
        b.show([piece('bar')]);
        b.change({ objects: [start()] });
        at(10_800);
        assert.equal(b.frame(), true, `${what}: it plays`);
        b.change({ objects: [end(start())] });
        b.frame();
        assert.equal(b.frame(), false, `${what}, then ${how}: no more frames`);
      });
    }
    const g = setup({ role: 'gm' });
    onClock(g, (at) => {
      at(10_000);
      g.show([gm(piece('bar'))]);
      g.change({ objects: [gm(start())] });
      at(10_800);
      assert.equal(g.frame(), true);
      g.change({ objects: [gm(start({ rev: 3 }), { gone: true })] });
      g.frame();
      assert.equal(g.frame(), false, `${what}, then gone on the game master's page: no more frames`);
    });
  }
});

test('the layer tells the page what stands before a figurine and what one stands on', () => {
  const c = setup({ page: { addScreens(list) { this.list = list; return () => (this.list = null); }, setWalk(fn) { this.walk = fn; } } });
  const { ctx } = c.app;
  c.show([shape('crate'), shape('deck', { walk: true, p: [4, 0, 8] }), piece('bar', { walk: true })]);
  ctx.scene.updateMatrixWorld(true);
  const boxes = ctx.list().map((o) => new THREE.Box3().setFromObject(o));
  assert.equal(boxes.length, 1, 'a deck is in the group of its level already');
  assert.ok(boxes[0].containsPoint(new THREE.Vector3(8, 0.5, 8)));
  assert.equal(ctx.walk('bar'), true, 'the game master lets one stand on it');
  assert.equal(ctx.walk('room-wall-1'), null, 'as the scene says');
  c.layer.dispose();
  assert.equal(ctx.list, null);
  assert.equal(ctx.walk, null);
});

test('the lamps of the scene shine from the first frame, go with their thing, and stay in their room', () => {
  const b = setup({ more(s) {
    s.lamp(1, 1, 1, 5);
    s.lamp(3, 1, 3, 5, { color: 0xff0000, power: 2 });
    s.object({ id: 'table', name: 'Стол' }, (k) => {
      k.block(1, 0.8, 1, wood, 5, 0, 1);
      s.lamp(5, 1, 1, 3, { flicker: 0.5 });
    });
  }, page: { groundBelow: (p) => new THREE.Vector3(p.x, 0, p.z) } });
  const { scene } = b.app.ctx;
  const glows = () => scene.getObjectsByProperty('name', 'lamp-glow').map((g) => g.position.toArray().map((v) => Math.round(v * 100) / 100));
  assert.equal(scene.getObjectsByProperty('name', 'lamp-light').length, 4, 'the lights are there before the first picture');
  for (let i = 0; i < 40; i++) b.frame();
  assert.deepEqual(glows(), [[0, 1, 1], [2, 1, -1]], 'the one without a look draws nothing');
  const [pool] = scene.getObjectsByProperty('name', 'lamp-pool');
  pool.geometry.computeBoundingBox();
  const box = pool.geometry.boundingBox.clone().applyMatrix4(pool.matrix.compose(pool.position, pool.quaternion, pool.scale));
  assert.deepEqual([box.min.x, box.max.x, box.min.z, box.max.z].map(Math.round), [-3, 3, -2, 2], 'its light ends at the walls');
  b.show([piece('table', { p: [-2, 0, 1] })]);
  for (let i = 0; i < 40; i++) b.frame();
  assert.deepEqual(glows()[1], [0, 1, 0], 'it moved with its table');
  b.show([piece('table', { rev: 2, wreck: { at: Date.now() - 1000, colors: [], pieces: [] } })]);
  for (let i = 0; i < 40; i++) b.frame();
  assert.equal(glows().length, 1, 'broken with it');
});

test('the card of a door closes when the figurine that stood by it goes away; one opened from afar stays, as does the GM\'s', () => {
  const door = (role) => {
    const chars = [sheet('rin', 'Рин')];
    const b = setup({ role, chars, tokens: [token('t-rin', 'rin', { p: [0, 0, 0] })] });
    const v = shape('d', { p: [0, 0, -1.5], mech: SWING, state: { v: 'closed', from: 'closed', since: 0 }, traits: { control: { who: 'party', may: ['operate'] } } });
    b.show([role === 'gm' ? gm(v) : v]);
    const walk = (x) => {
      b.socket.fire('token:move', { id: 't-rin', p: [x, 0, 0], ry: 0, final: true });
      b.frame();
    };
    return { layer: b.layer, walk };
  };
  const near = door('player');
  near.layer.select('d');
  near.walk(2);
  assert.equal(near.layer.selected(), 'd', 'still by it');
  near.walk(8);
  assert.equal(near.layer.selected(), null);
  near.layer.select('d');
  near.walk(9);
  assert.equal(near.layer.selected(), 'd', 'opened from afar');
  const master = door('gm');
  master.layer.select('d');
  master.walk(8);
  assert.equal(master.layer.selected(), 'd');
});
