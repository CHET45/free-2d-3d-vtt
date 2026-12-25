// The host over an app context: members pass through, and capture() drives the arbiter's exclusive mode `aim`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInputCore } from '../input-core.ts';
import { fxHostFromApp } from './host.ts';

const pointer = (over = {}) => ({ id: 1, x: 10, y: 20, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
const key = (code) => ({ code, key: code, shift: false, repeat: false });

function fakeCtx() {
  const classes = new Set();
  const input = createInputCore({ bodyClass: (name, on) => (on ? classes.add(name) : classes.delete(name)) });
  const toggles = [];
  const calls = [];
  const ctx = {
    scene: { name: 'scene' },
    renderer: { name: 'renderer' },
    root: { name: 'root' },
    rig: { camera: { name: 'camera' } },
    ui: { labelLayer: { name: 'labels' }, flashHint: (t) => calls.push(['hint', t]) },
    state: { quality: true },
    device: { coarse: false, reducedMotion: true, weak: false },
    input,
    markDirty: () => calls.push(['dirty']),
    markShadows: () => calls.push(['shadows']),
    shownAt: (y) => y < 3,
    onToggle: (fn) => (toggles.push(fn), () => toggles.splice(toggles.indexOf(fn), 1)),
    pickGround: (x, y) => ({ x, y, ground: true }),
    groundBelow: (p, reach) => ({ p, reach }),
    addFrame: (h) => {
      calls.push(['addFrame', h]);
      return () => calls.push(['removed', h]);
    },
  };
  return { ctx, input, classes, toggles, calls };
}

function recorder() {
  const got = [];
  return {
    got,
    handlers: {
      move: (x, y, touch) => got.push(['move', x, y, touch]),
      click: (x, y, touch) => got.push(['click', x, y, touch]),
      confirm: () => got.push(['confirm']),
      cancel: () => got.push(['cancel']),
    },
  };
}

const deps = { actors: { name: 'actors' }, clock: { name: 'clock' } };

test('the members come from the context', () => {
  const { ctx, calls } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);
  assert.equal(host.scene, ctx.scene);
  assert.equal(host.camera, ctx.rig.camera);
  assert.equal(host.renderer, ctx.renderer);
  assert.equal(host.root, ctx.root);
  assert.equal(host.labelLayer, ctx.ui.labelLayer);
  assert.equal(host.actors, deps.actors);
  assert.equal(host.clock, deps.clock);
  assert.equal(host.reducedMotion, true);
  assert.equal(host.shownAt(1), true);
  assert.equal(host.shownAt(5), false);
  assert.deepEqual(host.pickGround(3, 4), { x: 3, y: 4, ground: true });
  host.markDirty();
  host.hint('Привет');
  assert.deepEqual(calls, [['shadows'], ['hint', 'Привет']], 'effects pose figurines: the moving shadow map');
});

test('quality follows the switch', () => {
  const { ctx } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);
  assert.equal(host.quality(), true);
  ctx.state.quality = false;
  assert.equal(host.quality(), false);
});

test('onSwitch hears the level switches and quality only', () => {
  const { ctx, toggles } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);
  let heard = 0;
  host.onSwitch(() => heard++);
  for (const fn of toggles) {
    fn('labels', true);
    fn('level:attic', false);
    fn('quality', false);
    fn('ruler', true);
  }
  assert.equal(heard, 2);
});

test('addFrame passes the hooks to the engine and returns its remover', () => {
  const { ctx, calls } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);
  const hooks = { tick: () => false };
  const off = host.addFrame(hooks);
  off();
  assert.deepEqual(calls, [['addFrame', hooks], ['removed', hooks]]);
});

test('capture enters the mode aim with the body class aiming', () => {
  const { ctx, input, classes } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);
  const { handlers } = recorder();
  const release = host.capture(handlers);
  assert.equal(input.mode(), 'aim');
  assert.ok(classes.has('aiming'));
  release();
  assert.equal(input.mode(), null);
  assert.ok(!classes.has('aiming'));
});

test('hover, click and Enter reach the handlers; a touch is reported as one', () => {
  const { ctx, input } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);
  const { got, handlers } = recorder();
  host.capture(handlers);
  input.move(pointer({ buttons: 0, x: 5, y: 6 }));
  input.frame();
  assert.equal(input.down(pointer({ mouse: false, x: 7, y: 8 })), 'pass');
  input.up(pointer({ mouse: false, x: 7, y: 8, t: 10 }));
  assert.equal(input.key(key('Enter')), true);
  assert.equal(input.key(key('NumpadEnter')), true);
  assert.equal(input.key(key('KeyX')), false);
  assert.equal(input.key({ ...key('Enter'), repeat: true }), true, 'a held Enter confirms nothing');
  assert.deepEqual(got, [['move', 5, 6, false], ['click', 7, 8, true], ['confirm'], ['confirm']]);
});

test('the other keys are asked of the aim before the bindings of the page', () => {
  const { ctx, input } = fakeCtx();
  const { handlers } = recorder();
  const asked = [];
  let page = 0;
  input.bindKey('Tab', () => (page++, true));
  fxHostFromApp(ctx, deps).capture({ ...handlers, key: (k) => (asked.push(k.code), k.code === 'Tab') });
  assert.equal(input.key(key('Tab')), true);
  assert.equal(input.key(key('KeyX')), false);
  assert.deepEqual(asked, ['Tab', 'KeyX']);
  assert.equal(page, 0);
});

test('Escape and another mode cancel; the owner leaving does not', () => {
  const { ctx, input } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);

  const a = recorder();
  host.capture(a.handlers);
  assert.equal(input.key(key('Escape')), true);
  assert.deepEqual(a.got, [['cancel']]);
  assert.equal(input.mode(), null);

  const b = recorder();
  host.capture(b.handlers);
  input.enter({ id: 'ruler' });
  assert.deepEqual(b.got, [['cancel']]);
  assert.equal(input.mode(), 'ruler');

  const c = recorder();
  const release = host.capture(c.handlers);
  release();
  assert.deepEqual(c.got, []);
});

test('a stale release does not end a later aim', () => {
  const { ctx, input } = fakeCtx();
  const host = fxHostFromApp(ctx, deps);
  const first = recorder();
  const releaseFirst = host.capture(first.handlers);
  const second = recorder();
  host.capture(second.handlers);
  assert.deepEqual(first.got, [['cancel']]);
  releaseFirst();
  assert.equal(input.mode(), 'aim');
  assert.deepEqual(second.got, []);
});

test('with graphics settings: effect detail, particle density and extra lights come from them, and a change is heard', async () => {
  const { createQualityControl } = await import('../settings/control.ts');
  const { ctx, toggles } = fakeCtx();
  const kv = new Map();
  ctx.quality = createQualityControl({ get: (k) => kv.get(k) ?? null, set: (k, v) => kv.set(k, v) }, { weak: false, reducedMotion: false });
  const host = fxHostFromApp(ctx, deps);
  assert.equal(host.quality(), true);
  assert.equal(host.density(), 1);
  assert.equal(host.extraLights(), true);
  let heard = 0;
  host.onSwitch(() => heard++);
  ctx.quality.set({ fx: 'low', particles: 0.25, lights: false });
  assert.equal(host.quality(), false, 'detail follows the setting, not the old switch');
  assert.equal(ctx.state.quality, true);
  assert.equal(host.density(), 0.25);
  assert.equal(host.extraLights(), false);
  assert.equal(heard, 1);
  // the old switch's own event is heard as before
  for (const fn of toggles) fn('quality', false);
  assert.equal(heard, 2);
});

test('an effect by a figurine high over its floor is shown with that floor, not with the storey that lies as high', async () => {
  const { hostAbove } = await import('./host.ts');
  let lift = 9;
  const host = { shownAt: (y) => y < 3, quality: () => true };
  const own = hostAbove(host, () => lift);
  assert.deepEqual([own.shownAt(0), own.shownAt(10.5), own.shownAt(12.5), own.quality()], [true, true, false, true]);
  lift = 0;
  assert.equal(own.shownAt(10.5), false);
});
