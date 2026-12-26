// The abilities of a page in one call: the runtime and aiming each registered once as frame hooks, in that order;
// the hotbar's controller over aiming and casting; snapshots joined after the clock; the catalogue warning once;
// the sound switch; an aim cancelled when the link goes. Runtime, host, aiming, lab and debug hook are stand-ins.

import { dom } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const STANDINS = {
  'engine/table/tokens/attach.ts': 'export const tokenLayer = (ctx) => ctx.__layer ?? null;',
  'engine/fx/host.ts': 'export const fxHostFromApp = (ctx, deps) => globalThis.__ab.host(ctx, deps);',
  'engine/fx/index.ts': 'export const createFx = (host) => globalThis.__ab.fx(host);',
  'engine/table/aiming.ts': 'export const createAiming = (host, prims) => globalThis.__ab.aiming(host, prims);',
  'engine/fx/lab.ts': 'export const createLab = (host, fx, o) => globalThis.__ab.lab(host, fx, o);',
  'engine/fx/debug.ts': 'export const installFxDebug = (deps) => globalThis.__ab.debug(deps);',
  'engine/fx/lasting.ts': 'export const createLasting = (host, deps) => globalThis.__ab.lasting(host, deps);',
};

registerHooks({
  load(url, context, nextLoad) {
    const path = decodeURIComponent(url).replaceAll('\\', '/');
    for (const [tail, source] of Object.entries(STANDINS)) {
      if (path.endsWith(`/${tail}`)) return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { attachAbilities } = await import('./abilities.ts');
const { CATALOG_VERSION } = await import('../../shared/fx/catalog.ts');

function setup({ role = 'player', layer = true, sound = true, abilities = {} } = {}) {
  const log = [];
  const wireHandlers = new Map();
  const storeHandlers = [];
  const toggles = [];
  const toasts = [];
  let phase = 'ready';
  let synced;
  const whenSynced = new Promise((r) => (synced = r));
  let volume = 0.6;
  let aimDone = null;
  let aimActive = null;
  const aimListeners = new Set();

  globalThis.__ab = {
    host: (ctx, deps) => {
      log.push(['host', deps.actors === ctx.__layer.manager, deps.clock === clock]);
      return { name: 'host' };
    },
    fx: () => ({
      name: 'fx',
      prims: { name: 'prims' },
      audio: { volume: () => volume, setVolume: (v) => log.push(['volume', v]) },
      play: (ev) => log.push(['play', ev.id]),
      sync: (list) => log.push(['sync', list.map((e) => e.id)]),
      stop() {}, stopServer() {},
      dispose: () => log.push(['fx.dispose']),
    }),
    aiming: (host, prims) => {
      log.push(['aiming', host.name, prims.name]);
      return {
        name: 'aiming',
        begin(card, caster, done) {
          log.push(['begin', card.id, caster]);
          aimDone = done;
          aimActive = { ability: card.id, caster, ready: false, hint: 'Выберите фигурку', touch: false };
          aimListeners.forEach((fn) => fn());
        },
        confirm: () => log.push(['confirm']),
        cancel: () => log.push(['cancel']),
        active: () => aimActive,
        onChange: (fn) => (aimListeners.add(fn), () => aimListeners.delete(fn)),
        dispose: () => log.push(['aiming.dispose']),
      };
    },
    lab: (host, fx, o) => {
      log.push(['lab', typeof o.frame]);
      return { clear: () => log.push(['lab.clear']) };
    },
    debug: (deps) => log.push(['debug', !!deps.lab, !!deps.fx]),
    lasting: (host, deps) => {
      log.push(['lasting', host.name, typeof deps.decor]);
      return {
        set: (list) => log.push(['lasting.set', list]),
        tick: () => (log.push(['lasting.tick']), false),
        active: () => 0,
        dispose: () => log.push(['lasting.dispose']),
      };
    },
  };

  const clock = { now: () => 0, whenSynced: () => whenSynced };
  const frames = [];
  const hooks = [];
  let tokens = [];
  const ctx = {
    __layer: layer ? { manager: { name: 'manager' } } : undefined,
    state: { sound },
    onToggle: (fn) => (toggles.push(fn), () => toggles.splice(toggles.indexOf(fn), 1)),
    addFrame: (h) => {
      frames.push(h.name ?? (h.shadows === false ? 'lasting' : '?'));
      hooks.push(h);
      return () => log.push(['removeFrame', h.name]);
    },
    rig: { flyTo: (view, instant, force) => log.push(['flyTo', instant, force]) },
  };
  const sent = [];
  let answer = { ok: true, id: 'c1', at: 1, audience: 'all' };
  let release = null;
  const wire = {
    on: (event, fn) => wireHandlers.set(event, fn),
    request: (event, req, ms) => {
      sent.push([event, req, ms]);
      return new Promise((r) => (release = () => r(answer)));
    },
  };
  const store = {
    wire,
    blocked: new Set(),
    canAct: (id) => !store.blocked.has(id),
    paused: false,
    settings: () => ({ paused: store.paused }),
    phase: () => phase,
    ability: (id) => abilities[id],
    tokens: () => tokens,
    on: (topic, fn) => {
      storeHandlers.push([topic, fn]);
      return () => {};
    },
  };
  const slots = {};
  let refreshed = 0;
  const table = { ctx, store, role, clock, slots, toast: (t) => toasts.push(t), refresh: () => refreshed++ };
  return {
    table, log, frames, hooks, sent, toasts, toggles, wireHandlers, storeHandlers, slots,
    setTokens: (list) => {
      tokens = list;
      for (const [topic, fn] of storeHandlers) if (topic === 'tokens') fn({ topic: 'tokens' });
    },
    sync: () => synced(),
    setPhase: (p) => {
      phase = p;
      for (const [topic, fn] of storeHandlers) if (topic === 'phase') fn({ topic: 'phase' });
    },
    aimDone: () => aimDone,
    release: () => release(),
    refreshed: () => refreshed,
    endAim: () => {
      aimActive = null;
      aimListeners.forEach((fn) => fn());
    },
  };
}

const tick = () => new Promise((r) => setImmediate(r));
const ZAP = { view: 'public', rev: 1, id: 'zap', name: 'Удар', icon: { glyph: '✦', color: '#f00' }, description: '', cost: '', range: 30, target: { kind: 'token' } };

test('without the token layer it refuses to start', () => {
  const s = setup({ layer: false });
  assert.throws(() => attachAbilities(s.table), /attachTokens/);
});

test('the runtime, then aiming, then the lasting effects (no shadow pass) are the only frame hooks; the slots are filled and the HUD refreshed', () => {
  const s = setup();
  const layer = attachAbilities(s.table);
  assert.deepEqual(s.frames, ['fx', 'aiming', 'lasting']);
  assert.deepEqual(s.log.find((e) => e[0] === 'host'), ['host', true, true]);
  assert.deepEqual(s.log.find((e) => e[0] === 'aiming'), ['aiming', 'host', 'prims']);
  assert.deepEqual(s.log.find((e) => e[0] === 'lab'), ['lab', 'function']);
  assert.ok(s.log.some((e) => e[0] === 'debug'));
  assert.equal(typeof s.slots.aim.start, 'function');
  assert.equal(s.slots.describeTarget(ZAP), 'Фигурка, до 9 м (30 фт)');
  assert.equal(s.refreshed(), 1);
  assert.equal(layer.aiming.name, 'aiming');
});

test('start aims with the ability card, sends the cast in 1500 ms and is busy while it is out', async () => {
  const s = setup({ abilities: { zap: ZAP } });
  attachAbilities(s.table);
  const aim = s.slots.aim;
  let changes = 0;
  aim.onChange(() => changes++);
  aim.start('me', 'zap');
  assert.deepEqual(s.log.find((e) => e[0] === 'begin'), ['begin', 'zap', 'me']);
  assert.deepEqual(aim.state(), { token: 'me', ability: 'zap', ready: false, hint: 'Выберите фигурку', busy: false, touch: false });
  s.endAim();
  const target = { token: 'foe', point: null, targets: [], dest: null };
  s.aimDone()({ aim: target, over: null });
  const { rid, ...sent } = s.sent[0][1];
  assert.deepEqual([s.sent.length, s.sent[0][0], sent, s.sent[0][2]], [1, 'cast', { ability: 'zap', caster: 'me', aim: target }, 1500]);
  assert.equal(aim.state().busy, true);
  assert.equal(aim.state().ability, 'zap');
  s.release();
  await tick();
  assert.equal(aim.state(), null);
  assert.ok(changes >= 3);
});

test('a cancelled aim sends nothing; an unknown ability says so', () => {
  const s = setup({ abilities: { zap: ZAP } });
  attachAbilities(s.table);
  s.slots.aim.start('me', 'zap');
  s.aimDone()(null);
  assert.deepEqual(s.sent, []);
  s.slots.aim.start('me', 'gone');
  assert.deepEqual(s.toasts, ['Способность недоступна']);
  s.slots.aim.cancel();
  s.slots.aim.confirm();
  assert.ok(s.log.some((e) => e[0] === 'cancel') && s.log.some((e) => e[0] === 'confirm'));
});

test('start refuses a caster that may not act now: the reason as a toast, no aim', () => {
  const s = setup({ abilities: { zap: ZAP } });
  attachAbilities(s.table);
  s.table.store.blocked.add('me');
  s.slots.aim.start('me', 'zap');
  assert.deepEqual(s.toasts, ['Сейчас ваш персонаж не может действовать']);
  // on the pause of the table the toast says that
  s.table.store.paused = true;
  s.slots.aim.start('me', 'zap');
  assert.equal(s.toasts.at(-1), 'Стол на паузе: ходить, применять способности и открывать двери пока нельзя');
  assert.equal(s.log.some((e) => e[0] === 'begin'), false);
});

test('a snapshot joins running casts after the clock and warns once about a newer catalogue', async () => {
  const s = setup();
  attachAbilities(s.table);
  s.wireHandlers.get('snapshot')({ casts: [{ id: 'a' }], fxCatalog: CATALOG_VERSION + 1 });
  s.wireHandlers.get('snapshot')({ casts: [], fxCatalog: CATALOG_VERSION + 1 });
  s.sync();
  await tick();
  assert.deepEqual(s.log.filter((e) => e[0] === 'sync'), [['sync', []]]);
  assert.deepEqual(s.toasts, ['Вышла новая версия эффектов — обновите страницу']);
});

test('the sound switch sets the volume and is remembered', () => {
  dom.reset();
  const s = setup({ sound: false });
  attachAbilities(s.table);
  assert.deepEqual(s.log.find((e) => e[0] === 'volume'), ['volume', 0]);
  s.table.ctx.state.sound = true;
  for (const fn of s.toggles) fn('sound', true);
  assert.deepEqual(s.log.filter((e) => e[0] === 'volume').at(-1), ['volume', 0.6]);
  assert.equal(localStorage.getItem('dnd3d-sound'), '1');
  s.table.ctx.state.sound = false;
  for (const fn of s.toggles) fn('sound', false);
  assert.equal(localStorage.getItem('dnd3d-sound'), '0');
  for (const fn of s.toggles) fn('quality', true);
  assert.equal(localStorage.getItem('dnd3d-sound'), '0');
});

test('leaving the ready phase cancels the aim', () => {
  const s = setup();
  attachAbilities(s.table);
  s.setPhase('offline');
  assert.ok(s.log.some((e) => e[0] === 'cancel'));
});

test('a reset snapshot cancels the damage roll delayed after an already landed attack roll', async () => {
  const s = setup({ abilities: { zap: { ...ZAP, roll: { hit: '1d20+5', damage: '1d6' } } } });
  s.table.store.charOf = () => undefined;
  const rolled = [], timers = [];
  s.table.rolls = { charOf: () => null, roll: async (spec) => (rolled.push(spec), { ok: true, id: 'hit', t0: 0, until: 4000 }) };
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => (timers.push(fn), timers.length);
  try {
    attachAbilities(s.table);
    s.slots.aim.start('me', 'zap');
    s.aimDone()({ aim: { token: 'foe', point: null, targets: [], dest: null }, over: null });
    s.release();
    await tick();
    assert.equal(rolled.length, 1);
    s.wireHandlers.get('snapshot')({ casts: [], fxCatalog: CATALOG_VERSION });
    for (const done of timers) done();
    await tick();
    assert.equal(rolled.length, 1, 'the old damage must not become a new roll after reset');
  } finally { globalThis.setTimeout = original; }
});

test('a reset snapshot invalidates a cast request whose acknowledgement arrives afterwards', async () => {
  const s = setup({ abilities: { zap: { ...ZAP, roll: { damage: '1d6' } } } });
  s.table.store.charOf = () => undefined;
  const rolled = [];
  s.table.rolls = { charOf: () => null, roll: async (spec) => (rolled.push(spec), { ok: true, id: 'old', t0: 0, until: 4000 }) };
  attachAbilities(s.table);
  s.slots.aim.start('me', 'zap');
  s.aimDone()({ aim: { token: 'foe', point: null, targets: [], dest: null }, over: null });
  s.wireHandlers.get('snapshot')({ casts: [], fxCatalog: CATALOG_VERSION });
  s.release();
  await tick();
  assert.deepEqual(rolled, []);
});

test('dispose takes everything back', () => {
  const s = setup();
  const layer = attachAbilities(s.table);
  layer.dispose();
  for (const name of ['aiming.dispose', 'lab.clear', 'fx.dispose', 'lasting.dispose']) assert.ok(s.log.some((e) => e[0] === name), name);
  assert.deepEqual(s.log.filter((e) => e[0] === 'removeFrame').map((e) => e[1]).sort(), ['aiming', 'fx', undefined]);
  assert.equal(s.slots.aim, undefined);
  assert.equal(s.slots.describeTarget, undefined);
});

test('the lasting layer plays the effects the figurines of the store carry, fed again on every change of the figurines', () => {
  const s = setup();
  const layer = attachAbilities(s.table);
  assert.deepEqual(s.log.find((e) => e[0] === 'lasting'), ['lasting', 'host', 'function']);
  assert.deepEqual(s.log.filter((e) => e[0] === 'lasting.set').at(-1), ['lasting.set', []]);
  const block = { type: 'code', effect: 'contour', params: { width: 0.8 } };
  s.setTokens([
    { id: 'a', effects: [{ id: 'e1', block, color: '#7a5cff', t0: 5, seed: 3, name: 'Реакция', by: 'a', ends: null, palette: { glow: '#33ccff' } }] },
    { id: 'b' },
  ]);
  assert.deepEqual(s.log.filter((e) => e[0] === 'lasting.set').at(-1), ['lasting.set', [
    { id: 'e1', token: 'a', block, color: '#7a5cff', t0: 5, seed: 3, palette: { glow: '#33ccff' } },
  ]]);
  const hook = s.hooks.find((h) => h.shadows === false);
  assert.equal(hook.tick(), false);
  assert.ok(s.log.some((e) => e[0] === 'lasting.tick'));
  layer.dispose();
  assert.ok(s.log.some((e) => e[0] === 'lasting.dispose'));
});

test('the volume of «Настройки» reaches the sounds; the switch «Звук» still mutes them whole', async () => {
  const { setPageVolume } = await import('../settings/volume.ts');
  dom.reset();
  const s = setup({ sound: true });
  const fx = attachAbilities(s.table);
  const last = () => s.log.filter((e) => e[0] === 'volume').at(-1);
  setPageVolume(0.2);
  assert.deepEqual(last(), ['volume', 0.2]);
  for (const fn of s.toggles) fn('sound', false);
  assert.deepEqual(last(), ['volume', 0]);
  setPageVolume(0.8);
  assert.deepEqual(last(), ['volume', 0], 'muted stays muted');
  for (const fn of s.toggles) fn('sound', true);
  assert.deepEqual(last(), ['volume', 0.8], 'back on at the volume chosen meanwhile');
  fx.dispose();
  const n = s.log.length;
  setPageVolume(0.6);
  assert.equal(s.log.length, n, 'a disposed page no longer listens');
});
