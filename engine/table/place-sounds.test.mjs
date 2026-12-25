// The sounds of places: silent before the first touch and with the switch off, louder the nearer one looks, circles and
// sounds that come again, and gone with their thing.

import { dom } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { TONES, TONE_RATE, toneSamples } from '../core/tones.ts';
import { createBuilder } from '../scene.ts';
import { musicVolume } from '../settings/volume.ts';
// styles come with it: a static import would load them before the stand-in for the bundler
const { attachPlaceSounds, heardAt, waitOf } = await import('./place-sounds.ts');

beforeEach(() => {
  dom.reset();
  musicVolume.set(1);
});

/** A sound card that only remembers. */
function card() {
  const param = (value) => ({ value, setTargetAtTime(v) { this.value = v; } });
  const node = () => ({ connect: (to) => to, disconnect() {} });
  const c = {
    state: 'running', currentTime: 0, sources: [], decoded: 0, destination: {},
    playing: () => c.sources.filter((s) => s.on),
    resume: async () => void (c.state = 'running'), suspend: async () => void (c.state = 'suspended'), close: async () => {},
    createGain: () => ({ ...node(), gain: param(1) }),
    createBuffer: (_n, length, rate) => ({ duration: length / rate, copyToChannel() {} }),
    createBufferSource() {
      const s = { ...node(), on: false, start() { s.on = true; }, stop() { s.on = false; s.onended?.(); } };
      c.sources.push(s);
      return s;
    },
    decodeAudioData: async () => ({ duration: 2, file: ++c.decoded }),
  };
  return c;
}

function bench(declare, { sound = true } = {}) {
  const scene = new THREE.Scene();
  const m = new Proxy({}, { get: () => new THREE.MeshStandardMaterial() });
  const { builder, finish } = createBuilder({ title: 't', views: [], build() {} }, scene, m);
  declare(builder);
  const hooks = [], toggles = [], made = [], loaded = [];
  const objects = new Map();
  const ctx = {
    built: finish(), state: { sound }, rig: { camera: new THREE.PerspectiveCamera(), controls: { target: new THREE.Vector3() } },
    pieces: { state: () => 'merged' },
    addFrame: (h) => (hooks.push(h), () => hooks.splice(0)), onToggle: (fn) => (toggles.push(fn), () => {}),
  };
  const sounds = attachPlaceSounds({ ctx, store: { object: (id) => objects.get(id) } }, {
    context: () => (made.push(card()), made.at(-1)), load: async (url) => (loaded.push(url), new ArrayBuffer(8)),
  });
  return {
    sounds, made, loaded, objects,
    look(x) { ctx.rig.controls.target.set(x, 0, 0); ctx.rig.camera.position.set(x, 0, 0); },
    pass(seconds) { for (let t = 0; t < seconds; t += 0.1) for (const h of hooks) assert.equal(h.tick(0.1, 0), false, 'a sound draws no frame'); },
    touch: () => document.dispatchEvent(new Event('pointerup')),
    toggle(on) { ctx.state.sound = on; for (const fn of toggles) fn('sound', on); },
  };
}

test('nothing before the first touch; then a circle, louder the nearer one looks, and it stops when nobody hears it', () => {
  const b = bench((s) => s.sound(0, 0, 0, 'fire', { r: 10, volume: 0.8 }));
  b.pass(1);
  assert.equal(b.made.length, 0, 'no sound card is asked for');
  b.touch();
  b.pass(1);
  const [c] = b.made;
  assert.equal(c.playing().length, 1);
  assert.equal(c.sources[0].loop, true);
  assert.equal(b.sounds.state()[0].level, 0.8);
  b.look(5);
  b.pass(1);
  assert.equal(b.sounds.state()[0].level, 0.8 * 0.25);
  b.look(30);
  b.pass(1);
  assert.deepEqual(b.sounds.state()[0], { what: 'fire', level: 0, playing: true }, 'it dies away');
  b.pass(3);
  assert.equal(c.playing().length, 0);
  b.sounds.dispose();
});

test('with the sound off, or its volume at nothing, a page makes and loads nothing; switched off later it falls silent', async () => {
  const b = bench((s) => s.sound(0, 0, 0, '/scenes/x/bell.mp3'), { sound: false });
  b.touch();
  b.pass(2);
  assert.deepEqual([b.made.length, b.loaded.length], [0, 0]);
  musicVolume.set(0);
  b.toggle(true);
  b.pass(2);
  assert.deepEqual([b.made.length, b.loaded.length], [0, 0]);
  musicVolume.set(0.5);
  b.pass(1);
  assert.deepEqual(b.loaded, ['/scenes/x/bell.mp3']);
  await new Promise((r) => setTimeout(r, 5));
  b.pass(1);
  assert.equal(b.made[0].playing().length, 1);
  b.toggle(false);
  assert.equal(b.made[0].playing().length, 0);
  assert.equal(b.made[0].state, 'suspended');
  b.sounds.dispose();
});

test('a repeated sound comes again after its pause; a file out of hearing is not loaded; four at once at most', () => {
  const b = bench((s) => {
    s.sound(0, 0, 0, 'drip', { every: 2 });
    s.sound(100, 0, 0, './far.mp3');
    for (let i = 0; i < 6; i++) s.sound(1 + i * 0.1, 0, 0, 'hum');
  });
  b.touch();
  b.pass(0.5);
  assert.equal(b.made[0].playing().length, 3, 'the drop, heard best, has the fourth');
  b.pass(6);
  assert.ok(b.made[0].sources.filter((s) => !s.loop).length >= 3);
  assert.equal(b.loaded.length, 0);
  b.sounds.dispose();
});

test('a sound inside a thing is silent while the thing is hidden or broken', () => {
  const b = bench((s) => s.object({ id: 'clock', name: 'Часы' }, () => s.sound(0, 0, 0, 'hum')));
  b.touch();
  b.pass(1);
  assert.equal(b.sounds.state()[0].level > 0, true);
  b.objects.set('clock', { view: 'full', wreck: { pieces: [] } });
  b.pass(1);
  assert.equal(b.sounds.state()[0].level, 0);
  b.sounds.dispose();
});

test('a scene without sounds gets nothing; a wrong one is told in words', () => {
  assert.equal(bench(() => {}).sounds, null);
  assert.throws(() => bench((s) => s.sound(0, 0, 0, 'bell')), /there are fire, water, wind, hum, drip/);
  assert.throws(() => bench((s) => s.sound(0, 0, 0, 'fire', { r: 0 })), /distance above 0/);
  assert.throws(() => bench((s) => s.sound(0, 0, 0, 'fire', { volume: 2 })), /at most 1/);
  assert.throws(() => bench((s) => s.sound(0, 0, 0, 'drip', { every: [5, 2] })), /the least first/);
  assert.deepEqual([heardAt(0, 5), heardAt(5, 5), heardAt(9, 5)], [1, 0, 0]);
  assert.deepEqual([waitOf([2, 4], 0), waitOf([2, 4], 1)], [2, 4]);
});

test('the noises are as loud as each other, never cut, and a circle closes without a jump', () => {
  for (const name of TONES) {
    const s = toneSamples(name);
    let sum = 0, top = 0, jump = 0;
    for (let i = 0; i < s.length; i++) {
      sum += s[i] ** 2;
      top = Math.max(top, Math.abs(s[i]));
      if (i > 0) jump = Math.max(jump, Math.abs(s[i] - s[i - 1]));
    }
    assert.ok(Math.abs(Math.sqrt(sum / s.length) - 0.12) < 0.02, name);
    assert.ok(top <= 0.91, name);
    assert.ok(Math.abs(s[0] - s.at(-1)) <= jump, name);
    assert.ok(s.length <= 8 * TONE_RATE);
  }
});
