// The lasting layer of a page: every lasting effect a figurine of this page carries plays its code block from the
// server moment it started, in its loop for a late joiner, while it is on screen; it draws frames only while one is on
// screen and moving (decorative animation on, or its own fade in or out), and none at all when nothing is shown.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createLasting, LOOP_FROM, LOOP_LENGTH } from './lasting.ts';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

/** A 3D figure at `at`, drawn in the scene: one body mesh, so contour traces a shell over it. */
function actorAt(id, scene, at = [0, 0, 0], o = {}) {
  const body = new THREE.Group();
  body.position.set(at[0], at[1], at[2]);
  body.add(new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1, 4, 8).translate(0, 0.8, 0), new THREE.MeshStandardMaterial()));
  scene.add(body);
  const state = { visible: true, ...o };
  return {
    id,
    get visible() { return state.visible; },
    height: 1.8,
    radius: 0.4,
    kind: 'figure',
    facing: () => 0,
    feet: (out) => out.set(at[0], at[1], at[2]),
    pose: () => ({}),
    drawn: () => body,
    state,
  };
}

function setup(o = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 200);
  camera.position.set(0, 6, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const actors = new Map();
  let now = o.now ?? 100_000;
  let decor = o.decor ?? true;
  let quality = o.quality ?? 'high';
  let level = true;
  const switches = [];
  let dirty = 0;
  const host = {
    scene,
    camera,
    markDirty: () => dirty++,
    shownAt: () => level,
    onSwitch: (fn) => switches.push(fn),
    quality: () => quality === 'high',
    actors: { handle: (id) => actors.get(id) ?? null },
    clock: { now: () => now },
  };
  const layer = createLasting(host, { decor: () => decor });
  return {
    scene, camera, actors, layer, host,
    add: (id, at, more) => {
      const a = actorAt(id, scene, at, more);
      actors.set(id, a);
      return a;
    },
    setNow: (ms) => (now = ms),
    setDecor: (on) => (decor = on),
    setQuality: (q) => {
      quality = q;
      for (const fn of switches) fn();
    },
    setLevel: (on) => (level = on),
    dirty: () => dirty,
  };
}

const effect = (id, token, t0, o = {}) => ({
  id, token, t0, seed: 7, color: '#7a5cff',
  block: { type: 'code', effect: 'contour', dur: 6, params: { width: 0.8, ...(o.params ?? {}) } },
  ...o.more,
});

const groups = (s) => s.scene.children.filter((c) => c.name === 'fx-code-contour');
const shells = (s) => {
  const out = [];
  for (const g of groups(s)) g.traverse((m) => { if (m.isMesh) out.push(m); });
  return out;
};
const uniform = (s, name) => shells(s)[0].material.uniforms[name].value;

test('an effect on a figurine on screen plays its block from the server moment it started', () => {
  const s = setup();
  s.add('t1', [0, 0, 0]);
  s.layer.set([effect('e1', 't1', 99_000)]);
  assert.equal(s.layer.tick(), true);
  assert.equal(groups(s).length, 1);
  near(uniform(s, 'uTime'), 1);
  assert.ok(shells(s).every((m) => m.visible));
  s.setNow(101_500);
  assert.equal(s.layer.tick(), true);
  near(uniform(s, 'uTime'), 2.5);
  assert.equal(s.layer.active(), 1);
});

test('a late joiner joins it in its loop: fully lit, its time wrapped, and the same picture on two pages at one moment', () => {
  const twoHours = 2 * 3600 * 1000;
  const a = setup({ now: 50_000 + twoHours });
  const b = setup({ now: 50_000 + twoHours });
  for (const s of [a, b]) {
    s.add('t1');
    s.layer.set([effect('e1', 't1', 50_000)]);
    s.layer.tick();
  }
  const t = uniform(a, 'uTime');
  assert.ok(t >= LOOP_FROM && t < LOOP_FROM + LOOP_LENGTH, `${t}`);
  near(t, LOOP_FROM + ((twoHours / 1000 - LOOP_FROM) % LOOP_LENGTH));
  near(uniform(b, 'uTime'), t);
  near(uniform(b, 'uAlpha'), uniform(a, 'uAlpha'));
  assert.ok(uniform(a, 'uAlpha') > 0.6, 'past its rise, not still flaring up');
});

test('idle costs nothing: no effect, a figurine not on this page, behind the camera, hidden, or on a hidden level', () => {
  const s = setup();
  assert.equal(s.layer.tick(), false);
  s.layer.set([effect('e1', 'nobody', 99_000)]);
  assert.equal(s.layer.tick(), false);
  assert.equal(groups(s).length, 0);

  s.add('behind', [0, 0, 40]);
  s.layer.set([effect('e2', 'behind', 99_000)]);
  assert.equal(s.layer.tick(), false, 'outside the view');
  assert.equal(groups(s).length, 0);

  const shown = s.add('t1', [0, 0, 0]);
  s.layer.set([effect('e3', 't1', 99_000)]);
  assert.equal(s.layer.tick(), true);
  shown.state.visible = false;
  assert.equal(s.layer.tick(), true, 'one frame to take it off the screen');
  assert.equal(groups(s).length, 0);
  assert.equal(s.layer.tick(), false);
  shown.state.visible = true;
  s.setLevel(false);
  assert.equal(s.layer.tick(), false);
  assert.equal(groups(s).length, 0);
  s.setLevel(true);
  assert.equal(s.layer.tick(), true);
  assert.equal(groups(s).length, 1);
});

test('decorative animation off: it flares up and then rests, drawing no frames, still on its figurine', () => {
  const s = setup({ decor: false, now: 100_000 });
  s.add('t1');
  s.layer.set([effect('e1', 't1', 100_000)]);
  assert.equal(s.layer.tick(), true, 'its rise plays');
  s.setNow(100_200);
  assert.equal(s.layer.tick(), true);
  s.setNow(101_000);
  assert.equal(s.layer.tick(), true, 'the frame that reaches its full light');
  const rest = uniform(s, 'uTime');
  s.setNow(103_000);
  assert.equal(s.layer.tick(), false, 'at rest: no frames');
  assert.equal(uniform(s, 'uTime'), rest);
  assert.equal(groups(s).length, 1);
  assert.ok(shells(s).every((m) => m.visible));
  s.setDecor(true);
  assert.equal(s.layer.tick(), true);
  near(uniform(s, 'uTime'), 3);
});

test('an effect no longer listed fades out over its out time and is gone; one whose figurine left goes at once', () => {
  const s = setup();
  s.add('t1');
  s.add('t2', [1, 0, 0]);
  s.layer.set([effect('e1', 't1', 90_000), effect('e2', 't2', 90_000)]);
  s.layer.tick();
  const lit = uniform(s, 'uAlpha');
  s.layer.set([effect('e2', 't2', 90_000)]);
  s.setNow(100_400);
  assert.equal(s.layer.tick(), true);
  assert.equal(groups(s).length, 2, 'still fading');
  const half = shells(s).filter((m) => m.parent && m.material.uniforms.uAlpha.value < lit * 0.75);
  assert.ok(half.length > 0, 'dimmer half-way through its out time');
  s.setNow(101_000);
  s.layer.tick();
  assert.equal(groups(s).length, 1, 'gone after 0.8 s');
  s.actors.delete('t2');
  s.layer.set([]);
  assert.equal(s.layer.tick(), true);
  assert.equal(groups(s).length, 0);
  assert.equal(s.layer.tick(), false);
});

test('a change of effect quality builds it again on the low path', () => {
  const s = setup();
  s.add('t1');
  s.layer.set([effect('e1', 't1', 99_000)]);
  s.layer.tick();
  assert.equal(shells(s)[0].material.defines.LOW, undefined);
  s.setQuality('low');
  assert.equal(s.layer.tick(), true);
  assert.equal(shells(s)[0].material.defines.LOW, true);
  assert.equal(groups(s).length, 1);
});

test('a block this build cannot read draws nothing and breaks nothing; dispose takes everything away', () => {
  const s = setup();
  s.add('t1');
  s.layer.set([{ ...effect('bad', 't1', 99_000), block: { type: 'code', effect: 'no-such' } }, effect('e1', 't1', 99_000)]);
  assert.equal(s.layer.tick(), true);
  assert.equal(groups(s).length, 1);
  s.layer.dispose();
  assert.equal(groups(s).length, 0);
  assert.equal(s.layer.tick(), false);
});
