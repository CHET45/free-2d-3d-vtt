// The mark tool on the real arbiter core, fed with plain pointer samples: no canvas, no scene.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createInputCore } from '../input-core.ts';
import { createMarks, lookAtPoint, markOnClick } from './marks.ts';

const ptr = (x, y, over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
const escape = { code: 'Escape', key: 'Escape', shift: false, repeat: false };

/** The slice of the app the mark tool touches, with a place layer under it that counts the clicks it gets. */
function stage(allowed) {
  const body = new Set();
  const input = createInputCore({ bodyClass: (name, on) => (on ? body.add(name) : body.delete(name)) });
  const scene = { sky: false, placeClicks: 0 };
  input.layer({ click: () => (scene.placeClicks++, true) }, 0);
  const ctx = { input, pickSpot: (x, y) => (scene.sky ? null : new THREE.Vector3(x, 0, y)) };
  const sent = [];
  const marker = markOnClick(ctx, (p) => sent.push(p.toArray()), allowed);
  const click = (x, y, over = {}) => {
    input.down(ptr(x, y, over));
    input.up(ptr(x, y, { ...over, buttons: 0, t: 10 }));
  };
  return { input, body, scene, sent, marker, click };
}

// ── Alt+click ─────────────────────────────────────────────────────────────────

test('Alt+click drops a mark without arming, and the click goes no further', () => {
  const { input, scene, sent, marker, click } = stage();

  click(3, 4, { alt: true });
  assert.deepEqual(sent, [[3, 0, 4]]);
  assert.equal(scene.placeClicks, 0);
  assert.equal(marker.isArmed(), false);
  assert.equal(input.mode(), null);
});

test('a plain click is no mark until the tool is armed', () => {
  const { scene, sent, click } = stage();

  click(3, 4);
  assert.deepEqual(sent, []);
  assert.equal(scene.placeClicks, 1);
});

test('Alt+click marks while another tool is on, and leaves that tool on', () => {
  const { input, sent, click } = stage();
  let rulerClicks = 0;
  input.enter({ id: 'ruler', click: () => (rulerClicks++, true) });

  click(3, 4, { alt: true });
  assert.deepEqual(sent, [[3, 0, 4]]);
  assert.equal(rulerClicks, 0);
  assert.equal(input.mode(), 'ruler');
});

/** A scene for the marks with a server clock `skew` ms ahead of the page's. */
function markStage({ skew = 0, synced = true } = {}) {
  const frames = [];
  const time = { t: 1000 };
  const ctx = {
    scene: new THREE.Scene(), rig: { camera: new THREE.PerspectiveCamera() },
    addFrame: (h) => (frames.push(h), () => frames.splice(frames.indexOf(h), 1)),
    markDirty: () => assert.fail('a mark casts nothing: no shadow map is drawn anew for it'),
  };
  const clock = { now: () => time.t + skew, synced };
  const marks = createMarks(ctx, clock, () => time.t);
  /** A mark of the game master put `ago` ms before now. */
  const put = (x, ago = 0) => marks.show({ p: [x, 0, 2], gm: true, name: '', look: false, at: clock.now() - ago });
  const tick = (ms) => {
    time.t += ms;
    return frames[0].tick(0.1, 0);
  };
  return { ctx, frames, time, marks, put, tick };
}

test('a shown mark asks for its frames over the cached shadows, and for none once it is gone', () => {
  const { ctx, frames, put, tick } = markStage();
  assert.equal(frames.length, 0);
  put(1);
  put(2);
  assert.equal(frames.length, 1, 'one hook for all of them');
  assert.equal(frames[0].shadows, false);
  assert.equal(ctx.scene.children.length, 2);
  for (let s = 0; s < 7 && frames.length > 0; s += 0.1) assert.equal(tick(100), true);
  assert.equal(ctx.scene.children.length, 0);
  assert.equal(frames.length, 0);
});

test('a mark past its time when it comes is not made; one a little late lives the rest of its time', () => {
  const { ctx, frames, put, tick } = markStage({ skew: 500_000 });
  put(1, 6500);
  assert.equal(ctx.scene.children.length, 0);
  assert.equal(frames.length, 0);
  put(1, 4000);
  assert.equal(ctx.scene.children.length, 1);
  tick(1900);
  assert.equal(ctx.scene.children.length, 1);
  tick(200);
  assert.equal(ctx.scene.children.length, 0);
});

test('a hidden page draws no frame: the marks put meanwhile neither pile up nor flare up on the way back', () => {
  const { ctx, time, put, tick } = markStage();
  for (let i = 0; i < 5; i++) {
    put(i);
    time.t += 10_000;
  }
  assert.equal(ctx.scene.children.length, 1, 'each took the one before it away');
  tick(0);
  assert.equal(ctx.scene.children.length, 0, 'gone on the first frame drawn');
});

test('before the server\'s clock is measured a mark counts from its arrival', () => {
  const { ctx, marks, tick } = markStage({ synced: false });
  marks.show({ p: [1, 0, 2], gm: true, name: '', look: false, at: -500_000 });
  assert.equal(ctx.scene.children.length, 1);
  tick(5900);
  assert.equal(ctx.scene.children.length, 1);
  tick(200);
  assert.equal(ctx.scene.children.length, 0);
});

// ── Armed ─────────────────────────────────────────────────────────────────────

test('armed, the tool is the mode «mark» and every click is a mark', () => {
  const { input, body, scene, sent, marker, click } = stage();

  marker.setArmed(true);
  assert.equal(marker.isArmed(), true);
  assert.equal(input.mode(), 'mark');
  assert.deepEqual([...body].sort(), ['marking', 'tool-on']);

  click(3, 4);
  click(5, 6);
  assert.deepEqual(sent, [[3, 0, 4], [5, 0, 6]]);
  assert.equal(scene.placeClicks, 0);

  marker.setArmed(false);
  assert.equal(marker.isArmed(), false);
  assert.equal(input.mode(), null);
  assert.deepEqual([...body], []);
  click(7, 8);
  assert.deepEqual(sent, [[3, 0, 4], [5, 0, 6]]);
  assert.equal(scene.placeClicks, 1);
});

test('armed, Alt+click still drops one mark, not two', () => {
  const { sent, marker, click } = stage();
  marker.setArmed(true);

  click(3, 4, { alt: true });
  assert.deepEqual(sent, [[3, 0, 4]]);
});

test('the armed tool tells what a click will do', () => {
  const { input, marker } = stage();
  marker.setArmed(true);

  input.move(ptr(10, 10, { buttons: 0 }));
  const frame = input.frame();
  assert.equal(frame.hover?.hover?.tip, 'Щёлкните, чтобы поставить метку');
  assert.equal(frame.cursor, 'crosshair');
});

// ── The switch hears of every way the tool ends ───────────────────────────────

test('onChange fires when the tool is armed and when the switch disarms it', () => {
  const { marker } = stage();
  const heard = [];
  marker.onChange((armed) => heard.push(armed));

  marker.setArmed(true);
  marker.setArmed(false);
  assert.deepEqual(heard, [true, false]);
});

test('Escape disarms the tool and the switch hears of it', () => {
  const { input, marker } = stage();
  const heard = [];
  marker.onChange((armed) => heard.push(armed));
  marker.setArmed(true);

  assert.equal(input.key(escape), true);
  assert.equal(marker.isArmed(), false);
  assert.equal(input.mode(), null);
  assert.deepEqual(heard, [true, false]);
});

test('another tool taking over disarms the tool and the switch hears of it', () => {
  const { input, body, marker } = stage();
  const heard = [];
  marker.onChange((armed) => heard.push(armed));
  marker.setArmed(true);

  input.enter({ id: 'ruler', bodyClass: 'measuring' });
  assert.equal(marker.isArmed(), false);
  assert.deepEqual(heard, [true, false]);
  assert.deepEqual([...body].sort(), ['measuring', 'tool-on']);

  // Disarming what is not armed must not end the tool that took over
  marker.setArmed(false);
  assert.equal(input.mode(), 'ruler');
  assert.deepEqual(heard, [true, false]);
});

test('arming switches another tool off', () => {
  const { input, marker } = stage();
  const exits = [];
  input.enter({ id: 'ruler', exit: (why) => exits.push(why) });

  marker.setArmed(true);
  assert.deepEqual(exits, ['replaced']);
  assert.equal(input.mode(), 'mark');
});

test('arming twice changes nothing and is told once', () => {
  const { input, marker } = stage();
  const heard = [];
  marker.onChange((armed) => heard.push(armed));

  marker.setArmed(true);
  marker.setArmed(true);
  assert.deepEqual(heard, [true]);
  assert.equal(input.mode(), 'mark');
});

test('the tool can be armed again after it was ended from outside', () => {
  const { input, sent, marker, click } = stage();
  marker.setArmed(true);
  input.key(escape);

  marker.setArmed(true);
  assert.equal(input.mode(), 'mark');
  click(3, 4);
  assert.deepEqual(sent, [[3, 0, 4]]);
});

test('a listener that disarms as soon as it hears of the arming gets its way', () => {
  const { input, marker } = stage();
  const heard = [];
  marker.onChange((armed) => {
    heard.push(armed);
    if (armed) marker.setArmed(false);
  });

  marker.setArmed(true);
  assert.equal(marker.isArmed(), false);
  assert.equal(input.mode(), null);
  assert.deepEqual(heard, [true, false]);
});

test('a tool that takes the canvas back on its way out leaves the mark tool unarmed and the switch untold', () => {
  const { input, marker } = stage();
  const heard = [];
  marker.onChange((armed) => heard.push(armed));
  input.enter({ id: 'aim', exit: () => input.enter({ id: 'aim' }) });

  marker.setArmed(true);
  assert.equal(input.mode(), 'aim');
  assert.equal(marker.isArmed(), false);
  assert.deepEqual(heard, []);
});

test('what onChange returned takes the listener back', () => {
  const { marker } = stage();
  const heard = [];
  const off = marker.onChange((armed) => heard.push(armed));
  off();

  marker.setArmed(true);
  assert.deepEqual(heard, []);
});

// ── When marks are not allowed, and over the sky ──────────────────────────────

test('while marks are not allowed, Alt+click is an ordinary click', () => {
  let allowed = false;
  const { scene, sent, click } = stage(() => allowed);

  click(3, 4, { alt: true });
  assert.deepEqual(sent, []);
  assert.equal(scene.placeClicks, 1);

  allowed = true;
  click(3, 4, { alt: true });
  assert.deepEqual(sent, [[3, 0, 4]]);
  assert.equal(scene.placeClicks, 1);
});

test('while marks are not allowed, the armed tool sends nothing and still keeps the click', () => {
  let allowed = true;
  const { scene, sent, marker, click } = stage(() => allowed);
  marker.setArmed(true);

  allowed = false;
  click(3, 4);
  assert.deepEqual(sent, []);
  assert.equal(scene.placeClicks, 0);
  assert.equal(marker.isArmed(), true);
});

test('a click over the sky sends nothing and is still used', () => {
  const { scene, sent, marker, click } = stage();
  scene.sky = true;

  click(3, 4, { alt: true });
  marker.setArmed(true);
  click(3, 4);
  assert.deepEqual(sent, []);
  assert.equal(scene.placeClicks, 0);
});

// ── lookAtPoint ───────────────────────────────────────────────────────────────

/** A camera rig that writes down the flights it is asked for. */
function rigStage() {
  const calls = [];
  const state = { locked: false };
  const ctx = {
    rig: {
      camera: { position: new THREE.Vector3(0, 10, 10) },
      controls: { target: new THREE.Vector3(0, 0, 0) },
      isLocked: () => state.locked,
      flyTo: (view, instant, force) => calls.push(['fly', view.target.toArray(), instant, force]),
    },
    focusPlace: (p) => calls.push(['focus', p]),
    ui: { setView: (id) => calls.push(['view', id]) },
  };
  return { ctx, calls, state };
}

test('lookAtPoint flies to the point from the side the camera looks from, forced unless told otherwise', () => {
  const { ctx, calls } = rigStage();

  lookAtPoint(ctx, new THREE.Vector3(5, 0, 5));
  assert.deepEqual(calls, [['focus', null], ['fly', [5, 0, 5], false, true], ['view', null]]);

  calls.length = 0;
  lookAtPoint(ctx, new THREE.Vector3(5, 0, 5), false);
  assert.deepEqual(calls, [['focus', null], ['fly', [5, 0, 5], false, false], ['view', null]]);
});

test('lookAtPoint keeps the distance and the side of the camera', () => {
  const { ctx } = rigStage();
  let view = null;
  ctx.rig.flyTo = (v) => (view = v);

  lookAtPoint(ctx, new THREE.Vector3(5, 1, 5));
  const offset = view.position.clone().sub(view.target);
  assert.ok(Math.abs(offset.length() - 11) < 1e-9);
  assert.ok(offset.z > 0 && offset.y > 0 && Math.abs(offset.x) < 1e-9);
});

test('a flight that is not forced leaves a locked camera and the caption alone', () => {
  const { ctx, calls, state } = rigStage();
  state.locked = true;

  lookAtPoint(ctx, new THREE.Vector3(5, 0, 5), false);
  assert.deepEqual(calls, []);

  lookAtPoint(ctx, new THREE.Vector3(5, 0, 5));
  assert.deepEqual(calls, [['focus', null], ['fly', [5, 0, 5], false, true], ['view', null]]);
});
