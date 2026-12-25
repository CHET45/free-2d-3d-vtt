// The runtime of one page: idle costs one length check, casts become effects on the server clock, the oldest goes
// when too many play, a snapshot syncs the set, and a stop gives the scene back exactly as it was.
// The compiler and the block implementations belong to other modules; stand-ins take their place here, so what is
// tested is the runtime alone.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as THREE from 'three';

const STANDINS = {
  'shared/fx/compile.ts': 'export const compileFx = (fx, o) => globalThis.__fx.compile(fx, o);',
  'engine/fx/blocks/index.ts': 'export const IMPL = new Proxy({}, { get: (_, type) => ({ create: (env, p) => globalThis.__fx.create(env, p, type) }) });',
  'engine/fx/code/run.ts': 'export const createCodeInstance = (env) => globalThis.__fx.create(env, null, "code");',
};

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    const path = decodeURIComponent(url).replaceAll('\\', '/');
    for (const [tail, source] of Object.entries(STANDINS)) {
      if (path.endsWith(`/${tail}`)) return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { createFx } = await import('./index.ts');

const COST = { draws: 0, particles: 0, lights: 0, voices: 0 };
const fig = (token, p = [0, 0, 0]) => ({ token, p, ry: 0, h: 1.7, r: 0.4 });

function block(index, type, life = 1) {
  return { index, type, id: null, off: false, start: 0, hit: null, end: life, life, repeat: 1, every: 0.12, stagger: 0.08, fan: false, sfx: null, sfxAt: 0, p: {}, code: null, cost: COST };
}

let clock = 0;
performance.now = () => clock;

function install({ blocks = [block(0, 'burst')], duration = 1, track = null, onCreate } = {}) {
  const log = [];
  globalThis.__fx = {
    compile(fx, o) {
      log.push(['compile', o]);
      return {
        blocks, instances: blocks.map((b) => ({ block: b.index, r: 0, f: -1, t0: 0, t1: b.life, seed: 1 })),
        duration, marks: {}, track: o.target.relocate === 'caster' ? track : null, peak: COST, skipped: [],
      };
    },
    create(env, p, type) {
      log.push(['create', type, env.cast.ev.id]);
      onCreate?.(env);
      return { update: (t) => log.push(['update', type, env.cast.ev.id, t]), release: () => log.push(['release', type, env.cast.ev.id]) };
    },
  };
  return log;
}

function event(id, o = {}) {
  return {
    id, at: 0, dur: 1, seed: 5, by: '', name: 'Тест', icon: { glyph: '✦', color: '#7a5cff' }, kind: 'point', area: null,
    caster: fig(`caster-${id}`), targets: [], picked: false, point: [0, 0, 5], face: null, move: null, committed: true, fx: { blocks: [] },
    ...o,
  };
}

function fakeHost(o = {}) {
  const switches = [];
  const appended = [];
  const overlay = { className: '', width: 0, height: 0, style: {}, remove: () => appended.splice(appended.indexOf(overlay), 1), getContext: () => null };
  globalThis.document = { createElement: () => overlay };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.2, 0.4, 0.6);
  const canvas = { style: { transform: '', filter: '' } };
  const compiled = [];
  let dirty = 0;
  const host = {
    scene,
    camera: new THREE.PerspectiveCamera(),
    renderer: { domElement: canvas, toneMappingExposure: 1.05, compileAsync: async (...a) => compiled.push(a) },
    root: { clientWidth: 800, clientHeight: 600, appendChild: (el) => appended.push(el) },
    labelLayer: {},
    markDirty: () => dirty++,
    shownAt: () => true,
    onSwitch: (fn) => switches.push(fn),
    quality: () => o.quality ?? true,
    reducedMotion: o.reducedMotion ?? false,
    pickGround: () => null,
    groundBelow: () => null,
    addFrame: () => () => {},
    capture: () => () => {},
    hint: () => {},
    actors: o.actors ?? { handle: () => null, handles: () => [], pick: () => null, mark: () => {} },
    clock: { now: () => clock + (o.offset ?? 0), synced: true, whenSynced: async () => {}, measure: async () => {}, dispose() {} },
  };
  return { host, switches, appended, compiled, canvas, scene, dirty: () => dirty };
}

test('createFx adds the fx root and the light pool, prewarms, and registers no frame hook', async () => {
  clock = 0;
  install();
  const { host, compiled } = fakeHost();
  let added = 0;
  host.addFrame = () => (added++, () => {});
  const fx = createFx(host);
  const root = host.scene.children.find((o) => o.name === 'fx-root');
  assert.ok(root);
  assert.equal(host.scene.children.filter((o) => o.isPointLight).length, 2);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(compiled.length, 1);
  assert.equal(compiled[0][0], root);
  assert.equal(added, 0);
  assert.equal(fx.level(), 'full');
  fx.dispose();
});

test('with quality off at start the light pool is empty; reduced motion starts soft', () => {
  install();
  const { host, scene } = fakeHost({ quality: false, reducedMotion: true });
  const fx = createFx(host);
  assert.equal(scene.children.filter((o) => o.isPointLight).length, 0);
  assert.equal(fx.level(), 'soft');
  assert.equal(fx.stats().quality, 'low');
  assert.deepEqual(fx.stats().pools.sprite, [0, 24]);
  fx.dispose();
});

test('idle: tick says false and draws nothing', () => {
  install();
  const { host, dirty } = fakeHost();
  const fx = createFx(host);
  assert.equal(fx.tick(), false);
  assert.equal(dirty(), 0);
  fx.dispose();
});

test('play compiles the cast for its public targets and draws it on the server clock', () => {
  clock = 1000;
  const log = install();
  const { host } = fakeHost({ offset: 500 });
  const fx = createFx(host);
  const ev = event('a', {
    at: 1200, targets: [fig('t1')], area: { shape: 'circle', radius: 10 }, move: { from: [0, 0, 0], to: [0, 0, 3] },
    gm: { ability: 'x', audience: 'all', over: null, hidden: [fig('h1'), fig('h2')] },
  });
  const h = fx.play(ev);
  assert.deepEqual(log[0], ['compile', { target: { kind: 'point', area: { shape: 'circle', radius: 10 }, relocate: 'caster' }, main: '#7a5cff', targets: 1, extra: 2, seed: 5 }]);
  assert.equal(fx.play(ev), h, 'the same event returns the same handle');
  assert.equal(fx.get('a'), h);
  // server now is 1500, fx time zero at 1200: 0.3 s in
  assert.ok(Math.abs(h.time() - 0.3) < 1e-9);
  assert.equal(fx.tick(), true);
  assert.deepEqual(log.slice(1), [['create', 'burst', 'a'], ['update', 'burst', 'a', 0.3]]);
  assert.equal(fx.active(), 1);
  fx.dispose();
});

test('a cast that ended before it arrived is ignored', async () => {
  clock = 10_000;
  install();
  const { host } = fakeHost();
  const fx = createFx(host);
  const h = fx.play(event('old', { at: 1000 }));
  await h.done;
  assert.equal(fx.active(), 0);
  assert.equal(fx.get('old'), null);
  fx.dispose();
});

test('the last frame still draws, then the runtime is idle again', async () => {
  clock = 0;
  install();
  const { host } = fakeHost();
  const fx = createFx(host);
  const h = fx.play(event('a'));
  assert.equal(fx.tick(), true);
  clock = 2000;
  assert.equal(fx.tick(), true);
  await h.done;
  assert.equal(fx.active(), 0);
  assert.equal(fx.tick(), false);
  fx.dispose();
});

test('a ninth effect stops the oldest with a short fade; low quality allows four', () => {
  clock = 0;
  install({ duration: 10, blocks: [block(0, 'burst', 10)] });
  const { host } = fakeHost();
  const fx = createFx(host);
  const handles = [];
  for (let i = 0; i < 9; i++) handles.push(fx.play(event(`e${i}`)));
  fx.tick();
  clock = 200;
  fx.tick();
  assert.equal(fx.get('e0'), null);
  assert.equal(fx.active(), 8);
  fx.dispose();

  install({ duration: 10, blocks: [block(0, 'burst', 10)] });
  const low = fakeHost({ quality: false });
  const fx2 = createFx(low.host);
  for (let i = 0; i < 5; i++) fx2.play(event(`l${i}`));
  clock = 400;
  fx2.tick();
  assert.equal(fx2.active(), 4);
  fx2.dispose();
});

test('sync stops server effects the snapshot does not list and starts the new ones; manual ones stay', () => {
  clock = 0;
  install({ duration: 10, blocks: [block(0, 'burst', 10)] });
  const { host } = fakeHost();
  const fx = createFx(host);
  fx.play(event('keep'));
  fx.play(event('gone'));
  fx.play(event('lab'), { clock: 'manual' });
  fx.sync([event('keep'), event('new')]);
  clock = 500;
  fx.tick();
  assert.ok(fx.get('keep'));
  assert.ok(fx.get('new'));
  assert.ok(fx.get('lab'));
  assert.equal(fx.get('gone'), null);
  fx.stopServer();
  assert.equal(fx.active(), 1);
  fx.stopAll();
  assert.equal(fx.active(), 0);
  fx.dispose();
});

test('after a stop exposure, sky and canvas style are exactly as before', () => {
  clock = 0;
  const log = install({
    duration: 5,
    blocks: [block(0, 'grade', 5)],
    onCreate: (env) => {
      const slot = env.grade.push();
      slot.dim = 0.5;
      slot.sky = true;
      env.screen.shake(0.01, 0.01);
    },
  });
  const { host, canvas, scene } = fakeHost();
  canvas.style.transform = 'none';
  const sky = scene.background.clone();
  const fx = createFx(host);
  fx.play(event('dark'));
  fx.tick();
  assert.notEqual(host.renderer.toneMappingExposure, 1.05);
  assert.notEqual(canvas.style.transform, 'none');
  fx.stop('dark');
  assert.equal(fx.tick(), true, 'one more frame writes the scene back');
  assert.equal(host.renderer.toneMappingExposure, 1.05);
  assert.ok(scene.background.equals(sky));
  assert.equal(canvas.style.transform, 'none');
  assert.equal(canvas.style.filter, '');
  assert.equal(fx.tick(), false);
  assert.ok(log.some((l) => l[0] === 'release'));
  for (const [kind, [used]] of Object.entries(fx.stats().pools)) assert.equal(used, 0, kind);
  fx.dispose();
});

test('of two casts that move one caster the newer owns the track', () => {
  clock = 0;
  install({ duration: 5, blocks: [block(0, 'burst', 5)] });
  const writes = [];
  const caster = {
    id: 'k', visible: true, height: 2, radius: 0.5, kind: 'pawn', facing: () => 0, feet: (out) => out.set(0, 0, 0),
    pose: () => ({ carry: () => {}, move: () => {}, turn: (y) => writes.push(y), scale: () => {}, fade: () => {}, tint: () => {}, hideChrome: () => {} }),
  };
  const { host } = fakeHost({ actors: { handle: (id) => (id === 'k' ? caster : null), handles: () => [caster], pick: () => null, mark: () => {} } });
  const fx = createFx(host);
  fx.play(event('older', { caster: fig('k'), face: 1 }));
  fx.play(event('newer', { caster: fig('k'), face: 2 }));
  fx.tick();
  assert.deepEqual(writes, [2]);
  fx.dispose();
});

test('a newer cast that does not relocate leaves the older dash its carry; facing goes to the newest cast that turns', () => {
  clock = 0;
  install({ duration: 5, blocks: [block(0, 'burst', 5)], track: { t0: 0, t1: 4, mode: 'run', arc: 0, ease: 'linear' } });
  const carries = [];
  const turns = [];
  const caster = {
    id: 'k', visible: true, height: 2, radius: 0.5, kind: 'pawn', facing: () => 0, feet: (out) => out.set(0, 0, 10),
    pose: () => ({
      carry: (x, y, z) => carries.push([x, y, z]), move: () => {}, turn: (y) => turns.push(y), scale: () => {}, fade: () => {}, tint: () => {},
      hideChrome: () => {},
    }),
  };
  const { host } = fakeHost({ actors: { handle: (id) => (id === 'k' ? caster : null), handles: () => [caster], pick: () => null, mark: () => {} } });
  const fx = createFx(host);
  fx.play(event('dash', { caster: fig('k'), face: 1, move: { from: [0, 0, 0], to: [0, 0, 10] } }));
  fx.play(event('turn', { caster: fig('k'), face: 2 }));
  fx.play(event('still', { caster: fig('k') }));
  clock = 2000;
  fx.tick();
  assert.deepEqual(carries, [[0, 0, -5]], 'halfway along the dash, not at the destination the store snapped to');
  assert.deepEqual(turns, [2]);
  carries.length = 0;
  turns.length = 0;
  fx.stop('turn');
  fx.tick();
  assert.deepEqual(carries[0], [0, 0, -5]);
  assert.deepEqual(turns, [1], 'with the newer turn gone the dash turns its caster again');
  fx.dispose();
});

test('the quality switch halves the pools; setLevel changes the level', () => {
  install();
  let q = true;
  const { host, switches } = fakeHost();
  host.quality = () => q;
  const fx = createFx(host);
  q = false;
  for (const fn of switches) fn();
  assert.equal(fx.stats().quality, 'low');
  assert.deepEqual(fx.stats().pools.disc, [0, 16]);
  fx.setLevel('off');
  assert.equal(fx.level(), 'off');
  fx.dispose();
});

test('a code block is built by the code runner', () => {
  clock = 0;
  const log = install({ blocks: [block(0, 'code')] });
  const { host } = fakeHost();
  const fx = createFx(host);
  fx.play(event('c'));
  fx.tick();
  assert.deepEqual(log[1], ['create', 'code', 'c']);
  fx.dispose();
});

test('stats report effects, instances, pools, lights and voices', () => {
  clock = 0;
  install();
  const { host } = fakeHost();
  const fx = createFx(host);
  fx.play(event('s'));
  fx.tick();
  const s = fx.stats();
  assert.equal(s.effects, 1);
  assert.equal(s.instances, 1);
  assert.deepEqual(s.pools.lights, [0, 2]);
  assert.deepEqual(s.pools.voices, [0, 8]);
  assert.deepEqual(Object.keys(s).sort(), ['dropped', 'effects', 'errors', 'frameMs', 'instances', 'level', 'pools', 'quality']);
  fx.dispose();
});

test('dispose takes everything out of the scene and the page', () => {
  install();
  const { host, appended, scene } = fakeHost();
  const fx = createFx(host);
  fx.play(event('d'));
  fx.dispose();
  assert.equal(scene.children.length, 0);
  assert.deepEqual(appended, []);
  fx.dispose();
});

test('the light pool follows the settings: empty while effects are low or extra lights off, made once both are up, kept when lowered again', () => {
  clock = 0;
  const got = [];
  install({ onCreate: (env) => got.push(env.lights.acquire()) });
  let quality = false;
  let lights = false;
  const { host, switches, scene } = fakeHost();
  host.quality = () => quality;
  host.extraLights = () => lights;
  const fx = createFx(host);
  const count = () => scene.children.filter((o) => o.isPointLight).length;
  assert.equal(count(), 0);
  quality = true;
  for (const fn of switches) fn();
  assert.equal(count(), 0, 'extra lights are still off');
  lights = true;
  for (const fn of switches) fn();
  assert.equal(count(), 2, 'made without a reload');
  fx.play(event('a'));
  fx.tick();
  assert.ok(got.at(-1)?.isPointLight, 'a block gets a pooled light');
  assert.deepEqual(fx.stats().pools.lights, [1, 2]);
  quality = false;
  for (const fn of switches) fn();
  assert.equal(count(), 2, 'lowered: the lights stay, so no lit shader compiles again');
  fx.play(event('b'));
  fx.tick();
  assert.equal(got.at(-1), null, 'and hand out nothing');
  fx.dispose();
  assert.equal(count(), 0);
});

test('extra lights off at start: the light pool is empty', () => {
  install();
  const { host, scene } = fakeHost();
  host.extraLights = () => false;
  const fx = createFx(host);
  assert.equal(scene.children.filter((o) => o.isPointLight).length, 0);
  assert.equal(fx.stats().quality, 'high', 'effect detail is a setting of its own');
  fx.dispose();
});

test('extra lights turned off later: a block gets no pooled light, and gets one again once they are on', () => {
  clock = 0;
  const got = [];
  install({ onCreate: (env) => got.push(env.lights.acquire()) });
  const { host, switches } = fakeHost();
  let lights = true;
  host.extraLights = () => lights;
  const fx = createFx(host);
  lights = false;
  for (const fn of switches) fn();
  fx.play(event('a'));
  fx.tick();
  assert.equal(got.at(-1), null);
  lights = true;
  for (const fn of switches) fn();
  fx.play(event('b'));
  fx.tick();
  assert.ok(got.at(-1)?.isPointLight, 'a pooled light');
  fx.dispose();
});

test('particle density follows the setting', () => {
  install();
  const { host, switches } = fakeHost();
  let density = 1;
  host.density = () => density;
  const fx = createFx(host);
  assert.equal(fx.prims.particles(100).object.geometry.instanceCount, 100);
  density = 0.25;
  for (const fn of switches) fn();
  assert.equal(fx.prims.particles(100).object.geometry.instanceCount, 25);
  fx.dispose();
});

test('a frame of effects draws over the cached shadow map unless it poses a figurine, or lets one go back to rest', () => {
  clock = 0;
  install({ duration: 10, blocks: [block(0, 'burst', 10)] });
  let posing = false;
  globalThis.__fx.create = (env) => ({ update: () => (posing ? env.pose('t1') : null), release() {} });
  const writer = { carry() {}, move() {}, turn() {}, scale() {}, fade() {}, hideChrome() {} };
  const actor = { pose: () => writer, height: 1.7, radius: 0.4 };
  const { host, dirty } = fakeHost({ actors: { handle: () => actor, handles: () => [actor], pick: () => null, mark() {} } });
  const fx = createFx(host);
  fx.play(event('a'));
  const before = dirty();
  clock = 100;
  assert.equal(fx.tick(), true);
  assert.equal(dirty(), before, 'its tick draws the frame; nothing marks the scene dirty');
  assert.equal(fx.shadows(), false, 'a glow, particles, a ring: nothing that casts moved');
  posing = true;
  clock = 200;
  fx.tick();
  assert.equal(fx.shadows(), true, 'a figurine posed by the effect');
  posing = false;
  clock = 300;
  fx.tick();
  assert.equal(fx.shadows(), true, 'the frame it goes back to rest');
  clock = 400;
  fx.tick();
  assert.equal(fx.shadows(), false);
  fx.dispose();
});
