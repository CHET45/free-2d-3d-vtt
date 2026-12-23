// The drawn blocks inside the real effect runtime: every type draws something and gives everything back, a frame is
// a function of fx time alone, and each block follows S3 §5.4, §7.8, §7.9 and §7.11 in the numbers a test can see.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { BLOCKS } from '../../../shared/fx/catalog.ts';
import { compileFx } from '../../../shared/fx/compile.ts';
import { FT } from '../../../shared/units.ts';
import { createCodeInstance } from '../code/run.ts';
import { createCastContext } from '../context.ts';
import { createGrade } from '../grade.ts';
import { createLightPool } from '../lights.ts';
import { createEffect } from '../player.ts';
import { createPoses } from '../poses.ts';
import { createPrims, DISC_SHAPE } from '../prims/index.ts';
import { IMPL } from './index.ts';

const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not ${b}`);
const fig = (token, p, h = 1.7, r = 0.4) => ({ token, p, ry: 0, h, r });

function actor(id, feet) {
  const a = {
    id, visible: true, height: 2, radius: 0.5, kind: 'pawn', at: [...feet], last: null,
    facing: () => 0,
    feet(out) {
      return out.set(a.at[0], a.at[1], a.at[2]);
    },
    pose() {
      const rec = (a.last ??= {});
      return {
        carry: (...v) => (rec.carry = v), move: (...v) => (rec.move = v), turn: (...v) => (rec.turn = v), scale: (...v) => (rec.scale = v),
        fade: (...v) => (rec.fade = v), tint: () => {}, hideChrome: () => (rec.hidden = true),
      };
    },
  };
  return a;
}

/** A 2D context that records what is drawn; text is 0.6 em wide per character. */
function recordingContext() {
  const calls = [];
  const state = { globalAlpha: 1, font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, textAlign: 'start', textBaseline: 'alphabetic', lineJoin: 'miter' };
  const px = () => Number(/([\d.]+)px/.exec(state.font)?.[1] ?? 10);
  return new Proxy(state, {
    get(target, key) {
      if (key === 'calls') return calls;
      if (key in target) return target[key];
      if (key === 'measureText') return (s) => ({ width: [...s].length * px() * 0.6 });
      if (key === 'createRadialGradient' || key === 'createLinearGradient') return () => ({ addColorStop: (...v) => calls.push(['stop', ...v]) });
      return (...args) => calls.push([key, ...args, { alpha: target.globalAlpha, fill: target.fillStyle, font: target.font, align: target.textAlign }]);
    },
    set(target, key, v) {
      target[key] = v;
      return true;
    },
  });
}

function fakeScreen(camera) {
  const queue = [];
  const v = new THREE.Vector3();
  const s = {
    width: 800, height: 600, shakes: [], impacts: 0, ctx: recordingContext(),
    draw: (fn) => queue.push(fn),
    project(p) {
      v.copy(p).applyMatrix4(camera.matrixWorldInverse);
      if (v.z >= 0) return null;
      v.applyMatrix4(camera.projectionMatrix);
      return { x: ((v.x + 1) / 2) * 800, y: ((1 - v.y) / 2) * 600 };
    },
    shake: (dx, dy) => s.shakes.push([dx, dy]),
    impact: () => s.impacts++,
    apply() {},
    paint() {
      s.ctx = recordingContext();
      for (const fn of queue) fn(s.ctx, 800, 600);
      queue.length = 0;
    },
    reset() {
      queue.length = 0;
      s.shakes = [];
      s.impacts = 0;
      s.ctx = recordingContext();
    },
    dispose() {},
  };
  return s;
}

/** One cast with the given blocks, run by the real effect runtime on a manual clock. */
function stage(o = {}) {
  const fx = o.fx ?? { blocks: [o.block] };
  const kind = o.kind ?? 'token';
  const area = o.area ?? null;
  const targets = o.targets ?? (kind === 'token' ? [fig('t', [0, 0, 6])] : []);
  const ev = {
    id: 'e1', at: 0, dur: 1, seed: o.seed ?? 4242, by: '', name: 'Тест', icon: { glyph: '*', color: '#3366ff' }, kind, area,
    caster: fig('k', [0, 0, 0]), targets, picked: kind === 'token', point: o.point ?? [0, 0, 6], face: 0, move: o.move ?? null,
    committed: true, fx,
  };
  const timeline = compileFx(fx, { target: { kind, area, relocate: ev.move ? 'caster' : 'none' }, main: ev.icon.color, targets: targets.length, extra: 0, seed: ev.seed });
  assert.deepEqual(timeline.skipped, [], 'every block compiles');
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#8090a0');
  const root = new THREE.Group();
  scene.add(root);
  const prims = createPrims(root);
  const lights = createLightPool(scene, o.lights ?? 2);
  const renderer = { toneMappingExposure: 1 };
  const grade = createGrade({ renderer, scene });
  const camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 500);
  camera.position.set(0, 8, -12);
  camera.lookAt(0, 1, 3);
  camera.updateMatrixWorld();
  const screen = fakeScreen(camera);
  const sounds = [];
  const audio = { play: (name, opts) => sounds.push([name, opts]), setVolume() {}, volume: () => 1, unlocked: true, dispose() {} };
  const list = o.actors ?? [actor('k', [0, 0, 0]), ...targets.map((f) => actor(f.token, f.p))];
  const byId = new Map(list.map((a) => [a.id, a]));
  const actors = { handle: (id) => byId.get(id) ?? null, handles: () => list, pick: () => null, mark: () => {} };
  let shown = true;
  const quality = o.quality ?? 'high';
  const host = {
    scene, camera, renderer, root: null, labelLayer: null, markDirty() {}, shownAt: () => shown, onSwitch() {}, quality: () => quality === 'high',
    reducedMotion: false, pickGround: () => null, groundBelow: (p) => new THREE.Vector3(p.x, 0, p.z), addFrame: () => () => {}, capture: () => () => {},
    hint() {}, actors, clock: { now: () => 0 },
  };
  const poses = createPoses();
  const stats = { dropped: 0, errors: 0 };
  const warnings = [];
  let now = 0;
  const deps = {
    host, poses, prims, screen, grade, lights, audio,
    create: (env) => (env.block.type === 'code' ? createCodeInstance(env) : IMPL[env.block.type].create(env, env.block.p)),
    quality: () => quality, level: () => o.level ?? 'full', stats, now: () => now, onEnd() {},
  };
  const effect = createEffect(ev, timeline, createCastContext(ev, timeline), { manual: true, actors, sound: true, loop: false, rate: 1, solo: null, localStart: 0 }, deps);
  function frame(move) {
    const warn = console.warn;
    console.warn = (...a) => warnings.push(a.map(String).join(' '));
    try {
      screen.reset();
      for (const a of list) a.last = null;
      poses.begin();
      move();
      poses.end();
      grade.apply();
      screen.paint();
    } finally {
      console.warn = warn;
    }
    assert.equal(stats.errors, 0, warnings.join('\n'));
  }
  return {
    ev, timeline, scene, root, prims, lights, renderer, screen, sounds, actors: byId, stats, camera,
    setShown: (v) => (shown = v),
    /** Seek to fx time t and draw that frame. */
    at: (t) => frame(() => {
      effect.handle.seek(t);
      effect.frame(now);
    }),
    /** Let the clock run for ms and draw one frame. */
    run: (ms) => frame(() => {
      effect.handle.resume();
      now += ms;
      effect.frame(now);
    }),
    /** Let the effect run past its end, so that it finishes. */
    end: () => frame(() => {
      effect.handle.resume();
      now += 1e6;
      effect.frame(now);
    }),
    visible: (name) => root.children.filter((c) => c.visible && (!name || c.name === name)),
    lit: () => scene.children.filter((c) => c.isPointLight && c.intensity > 0),
  };
}

const POOLS = ['sprite', 'particles', 'ribbon', 'disc', 'mesh'];
function assertEmpty(s, what) {
  const used = s.prims.used();
  for (const k of POOLS) assert.equal(used[k][0], 0, `${what}: ${k} left in use`);
  assert.equal(s.lit().length, 0, `${what}: a light left on`);
  near(s.renderer.toneMappingExposure, 1, 1e-9, `${what}: exposure`);
  assert.equal(s.scene.background.getHexString(), '8090a0', `${what}: sky`);
}

/** Everything a viewer could see this frame, as plain data. */
function snapshot(s) {
  const value = (v) => {
    if (typeof v === 'number') return Math.round(v * 1e6) / 1e6;
    if (Array.isArray(v)) return v.map(value);
    if (v && typeof v.toArray === 'function') return v.toArray().map(value);
    if (v && v.isTexture) return `texture ${v.image?.width}x${v.image?.height}`;
    return v;
  };
  const objects = s.root.children.filter((c) => c.visible).map((c) => ({
    name: c.name, position: value(c.position), scale: value(c.scale), quaternion: value(c.quaternion.toArray()),
    count: c.geometry.instanceCount ?? null,
    uniforms: Object.fromEntries(Object.entries(c.material.uniforms).map(([k, u]) => [k, value(u.value)])),
  })).map((o) => JSON.stringify(o)).sort();
  const lights = s.lit().map((l) => [value(l.position), value(l.intensity), value(l.distance), l.color.getHexString()]);
  const actors = [...s.actors.values()].map((a) => JSON.stringify(a.last));
  return { objects, lights, actors, shakes: value(s.screen.shakes), impacts: s.screen.impacts, drawn: JSON.stringify(s.screen.ctx.calls), exposure: s.renderer.toneMappingExposure };
}

// Every catalogue example, made runnable alone: references to other blocks become times, a dash gets a move.
function exampleOf(type) {
  const block = JSON.parse(BLOCKS[type].example);
  if (typeof block.at === 'string') block.at = 0.2;
  delete block.id;
  return block;
}
const AREA = { shape: 'circle', radius: 15 };
const AROUND = [fig('t1', [1, 0, 6]), fig('t2', [-2, 0, 5])];
const MOVE = { from: [0, 0, 0], to: [0, 0, 6] };
// a reaction on "target" needs a picked figurine
const exampleStage = (type, o = {}) => stage({ block: exampleOf(type), kind: type === 'react' ? 'token' : 'point', area: AREA, targets: AROUND, move: type === 'dash' ? MOVE : null, ...o });

/** What a frame shows of a block, whatever its layer. */
function didSomething(s) {
  return s.visible().length > 0 || s.lit().length > 0 || s.screen.ctx.calls.length > 0 || s.screen.shakes.some(([x, y]) => x !== 0 || y !== 0)
    || s.screen.impacts > 0 || s.renderer.toneMappingExposure < 1 || s.sounds.length > 0
    || [...s.actors.values()].some((a) => a.last && (a.last.move?.some((v) => v !== 0) || a.last.fade || a.last.scale?.some((v) => v !== 1)));
}

const TYPES = Object.keys(IMPL);

test('IMPL has every drawn block type of the catalogue', () => {
  assert.deepEqual(TYPES.sort(), Object.keys(BLOCKS).filter((t) => t !== 'beat' && t !== 'code').sort());
});

for (const type of TYPES) {
  test(`${type}: the catalogue example draws, runs both ways without an error, and gives everything back`, () => {
    const s = exampleStage(type);
    const end = s.timeline.duration;
    let drew = false;
    s.at(0);
    for (let i = 0; i < 40 && s.timeline.instances.some((inst) => inst.t1 > 0); i++) {
      s.run(end * 25);
      drew ||= didSomething(s);
    }
    for (let i = 20; i >= 0; i--) {
      s.at((end * i) / 20);
      drew ||= didSomething(s);
    }
    assert.ok(drew, `${type} drew nothing`);
    assert.equal(s.stats.dropped, 0, `${type} dropped an instance`);
    s.end();
    assertEmpty(s, type);
  });
}

for (const type of TYPES) {
  test(`${type}: a frame is a function of fx time alone, seeked to or played up to`, () => {
    const a = exampleStage(type);
    const b = exampleStage(type);
    const end = a.timeline.duration;
    for (const k of [0.1, 0.35, 0.6, 0.85]) {
      a.at(end * k);
      b.at(end * 0.95);
      b.at(end * 0.02);
      b.at(end * k);
      assert.deepEqual(snapshot(b), snapshot(a), `${type} at ${k}`);
    }
  });
}

test('the same cast with another seed scatters differently', () => {
  const block = { type: 'slash', randomAngle: 90, spread: 10 };
  const a = stage({ block, seed: 1 });
  const b = stage({ block, seed: 2 });
  a.at(0.1);
  b.at(0.1);
  assert.notDeepEqual(snapshot(a).objects, snapshot(b).objects);
});

test('a hidden level hides world blocks', () => {
  for (const block of [{ type: 'projectile', glow: 1, trail: 6 }, { type: 'burst' }, { type: 'area', shape: 'circle' }, { type: 'dome' }, { type: 'shape' }]) {
    const s = stage({ block });
    s.setShown(false);
    s.at(0.25);
    assert.deepEqual(s.visible().map((c) => c.name), [], block.type);
  }
});

test('projectile: the head flies from the caster to the target in dur, then only the trail fades', () => {
  const s = stage({ block: { type: 'projectile', dur: 0.5, fade: 0.2, shape: 'orb', trail: 6, glow: 1 } });
  s.at(0);
  const head = () => s.visible('fx-mesh-sphere')[0];
  near(head().position.x, 0, 1e-6);
  near(head().position.y, 1.1, 1e-6, 'centre of a 2 m figurine');
  near(head().position.z, 0, 1e-6);
  s.at(0.25);
  near(head().position.z, 3, 1e-6, 'linear ease: half way');
  near(head().scale.x, 1.2 * FT / 2, 1e-9, 'size is the diameter');
  assert.equal(s.visible('fx-sprite').length, 1, 'halo');
  s.at(0.5);
  near(head().position.z, 6, 1e-6);
  s.at(0.6);
  assert.equal(head(), undefined, 'the head is gone after arrival');
  const trail = s.visible('fx-ribbon')[0];
  assert.ok(trail, 'the trail stays while it fades');
  near(trail.material.uniforms.uAlpha.value, 0.5, 1e-6);
});

test('projectile: arc lifts the middle of the flight, curve bends it sideways and flips on the next instance', () => {
  const s = stage({ block: { type: 'projectile', dur: 1, arc: 10, curve: 4, repeat: 2, every: 0 }, kind: 'token' });
  s.at(0.5);
  const heads = s.visible('fx-mesh-sphere').map((h) => h.position);
  assert.equal(heads.length, 2);
  near(heads[0].y, 1.1 + 10 * FT, 1e-6, 'arc');
  near(Math.abs(heads[0].x), 4 * FT, 1e-6, 'curve');
  near(heads[0].x, -heads[1].x, 1e-6, 'the second instance bows the other way');
});

test('beam: the front reaches the end at extend, then fades during out', () => {
  const s = stage({ block: { type: 'beam', dur: 1, extend: 0.4, out: 0.25 } });
  const ray = () => s.visible('fx-ribbon')[0].material.uniforms;
  s.at(0.2);
  near(ray().uWin.value.y, 0.5);
  s.at(0.5);
  near(ray().uWin.value.y, 1);
  near(ray().uAlpha.value, 1);
  s.at(0.9);
  near(ray().uAlpha.value, 0.4, 1e-6);
});

test('beam: jitter bends the line 18 times a second, the same on every screen', () => {
  const s = stage({ block: { type: 'beam', dur: 1, jitter: 1, width: 2 } });
  s.at(0.1);
  const first = [...s.visible('fx-ribbon')[0].material.uniforms.uJit.value];
  near(s.visible('fx-ribbon')[0].material.uniforms.uJitAmp.value, 2 * FT * 2.5, 1e-9);
  assert.ok(first.some((v) => v !== 0) && first.every((v) => v >= -1 && v <= 1));
  s.at(0.105);
  assert.deepEqual(s.visible('fx-ribbon')[0].material.uniforms.uJit.value, first, 'same step');
  s.at(0.2);
  assert.notDeepEqual(s.visible('fx-ribbon')[0].material.uniforms.uJit.value, first, 'next step');
});

test('burst: grows by its ease, or collapses with implode; sparks and a scorch on the ground', () => {
  const grow = stage({ block: { type: 'burst', radius: 10, dur: 1, ease: 'linear', sparks: 20, scorch: 3 } });
  grow.at(0.25);
  near(grow.visible('fx-mesh-sphere')[0].scale.x, 10 * FT * 0.25, 1e-9);
  assert.equal(grow.visible('fx-particles').length, 1);
  const scorch = grow.visible('fx-disc')[0];
  near(scorch.position.y, 0, 1e-9, 'the scorch lies on the ground');
  grow.at(2);
  assert.equal(grow.visible('fx-mesh-sphere').length, 0, 'the fireball is over');
  assert.equal(grow.visible('fx-disc').length, 1, 'the scorch stays for its time');
  const shrink = stage({ block: { type: 'burst', radius: 10, dur: 1, ease: 'linear', implode: true } });
  shrink.at(0.25);
  near(shrink.visible('fx-mesh-sphere')[0].scale.x, 10 * FT * 0.75, 1e-9);
});

test('burst: each shape uses its primitive', () => {
  const names = { sphere: 'fx-mesh-sphere', ring: 'fx-disc', column: 'fx-mesh-cylinder', shock: 'fx-mesh-sphere', star: 'fx-sprite' };
  for (const [shape, name] of Object.entries(names)) {
    const s = stage({ block: { type: 'burst', shape, sparks: 0, glow: 0 } });
    s.at(0.2);
    assert.deepEqual(s.visible().map((c) => c.name), [name], shape);
  }
});

test('area: "aim" lays the aimed cone with its apex at the caster, turned to the aim', () => {
  const s = stage({ block: { type: 'area' }, kind: 'direction', area: { shape: 'cone', length: 30, angle: 60 }, point: [9.144, 0, 0], targets: [] });
  s.at(0.5);
  const disc = s.visible('fx-disc')[0];
  const u = disc.material.uniforms;
  assert.equal(u.uShape.value, DISC_SHAPE.sector);
  near(u.uSize.value.x, 30 * FT, 1e-9);
  near(u.uHalf.value, Math.PI / 6, 1e-9);
  near(disc.position.length(), 0, 1e-9);
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(disc.quaternion);
  near(fwd.x, 1, 1e-6);
});

test('area: a line is a box from the caster, a ring has a band', () => {
  const line = stage({ block: { type: 'area' }, kind: 'direction', area: { shape: 'line', length: 40, width: 5 }, point: [0, 0, 12.192], targets: [] });
  line.at(0.5);
  const box = line.visible('fx-disc')[0];
  assert.equal(box.material.uniforms.uShape.value, DISC_SHAPE.box);
  near(box.position.z, 20 * FT, 1e-6, 'centred half way along');
  near(box.material.uniforms.uSize.value.x, 5 * FT, 1e-9);
  near(box.material.uniforms.uSize.value.y, 40 * FT, 1e-9);
  const ring = stage({ block: { type: 'area', shape: 'ring', radius: 10, width: 2 } });
  ring.at(0.5);
  const u = ring.visible('fx-disc')[0].material.uniforms;
  assert.equal(u.uShape.value, DISC_SHAPE.ring);
  near(u.uInner.value, 8 * FT, 1e-9);
});

test('light: power through the envelope; an empty pool or low quality draws nothing', () => {
  const s = stage({ block: { type: 'light', power: 4, in: 0.1, out: 0.1, dur: 1, radius: 30 } });
  s.at(0.5);
  assert.equal(s.lit().length, 1);
  near(s.lit()[0].intensity, 4);
  near(s.lit()[0].distance, 30 * FT, 1e-9);
  s.at(0.05);
  near(s.lit()[0].intensity, 2, 1e-9);
  const none = stage({ block: { type: 'light' }, lights: 0 });
  none.at(0.2);
  assert.equal(none.lit().length, 0);
  const low = stage({ block: { type: 'light' }, quality: 'low' });
  low.at(0.2);
  assert.equal(low.lit().length, 0);
});

test('strike: wind-up pulls back, the lunge stops at the bases, the recoil returns; the target is knocked', () => {
  const s = stage({ block: { type: 'strike', windup: 0.2, lunge: 0.2, recoil: 0.4, back: 2, reach: 30, knock: 2, ease: 'linear' } });
  const caster = s.actors.get('k');
  const target = s.actors.get('t');
  s.at(0.2);
  near(caster.last.move[2], -2 * FT, 1e-9, 'pulled back');
  s.at(0.4);
  near(caster.last.move[2], 6 - 1, 1e-9, 'the bases touch');
  near(target.last.move[2], 2 * FT, 1e-9, 'knocked back at contact');
  assert.equal(s.visible('fx-ribbon').length, 1, 'the swing trace');
  s.at(0.6);
  near(caster.last.move[2], 5 * 0.25, 1e-9, 'half way back by out(u)');
  s.at(0.79);
  assert.equal(s.visible('fx-ribbon').length, 0, 'the trace lasts at most 0.18 s');
});

test('strike: reach caps the lunge', () => {
  const s = stage({ block: { type: 'strike', windup: 0.2, lunge: 0.2, recoil: 0.4, reach: 6, ease: 'linear' } });
  s.at(0.4);
  near(s.actors.get('k').last.move[2], 6 * FT, 1e-9);
});

test('react: pushed away from the caster at the peak, squashed, hidden on request', () => {
  const s = stage({ block: { type: 'react', on: 'target', push: 3, dur: 1, squash: 0.5, shake: 0, ease: 'linear', hide: true } });
  s.at(0.15);
  const t = s.actors.get('t');
  near(t.last.move[2], 3 * FT, 1e-9);
  near(t.last.scale[1], 1.5, 1e-9);
  near(t.last.scale[0], 0.75, 1e-9);
  assert.deepEqual(t.last.fade, [0]);
  assert.equal(s.visible('fx-sprite').length, 1, 'the flare');
  s.at(0.999);
  near(t.last.move[2], 0, 1e-2, 'back by the end');
});

test('react: a figurine this screen does not have is skipped', () => {
  const s = stage({ block: { type: 'react', on: 'target' }, actors: [actor('k', [0, 0, 0])] });
  s.at(0.1);
  assert.equal(s.stats.dropped, 1);
});

test('dash: afterimages appear as the figurine passes and linger; low quality keeps two', () => {
  const block = { type: 'dash', dur: 0.4, ghosts: 5, ghostFade: 0.4 };
  const s = stage({ block, kind: 'point', targets: [], move: MOVE });
  s.at(0.1);
  assert.equal(s.visible('fx-mesh-capsule').length, 1, 'one passed after a quarter');
  s.at(0.45);
  assert.equal(s.visible('fx-mesh-capsule').length, 5);
  const low = stage({ block, kind: 'point', targets: [], move: MOVE, quality: 'low' });
  low.at(0.45);
  assert.equal(low.visible('fx-mesh-capsule').length, 2);
});

const texts = (s) => s.screen.ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);

test('banner: upper case, drawn on the overlay; only the newest banner shows', () => {
  const one = stage({ block: { type: 'banner', text: 'удар', sub: 'тише', dur: 1 } });
  one.at(0.5);
  assert.deepEqual(texts(one), ['УДАР', 'ТИШЕ']);
  const two = stage({ fx: { blocks: [{ type: 'banner', text: 'а', dur: 1 }, { type: 'banner', text: 'б', at: 0.1, dur: 1 }] } });
  two.at(0.5);
  assert.deepEqual(texts(two), ['Б']);
});

test('banner: "slam" stamps in from 2.4 times the size; the soft level shows it plain', () => {
  const block = { type: 'banner', look: 'slam', in: 0.2, dur: 1 };
  const scales = (s) => s.screen.ctx.calls.filter((c) => c[0] === 'scale').map((c) => c[1]);
  const full = stage({ block });
  full.at(0.01);
  assert.ok(scales(full).some((v) => v > 2), 'big at first');
  const soft = stage({ block, level: 'soft' });
  soft.at(0.01);
  assert.ok(scales(soft).every((v) => v === 1));
});

test('banner: a long line is made smaller until it fits 86% of the width', () => {
  const s = stage({ block: { type: 'banner', text: 'очень длинное название приёма', caps: false, dur: 1 } });
  s.at(0.5);
  const call = s.screen.ctx.calls.find((c) => c[0] === 'fillText');
  const px = Number(/([\d.]+)px/.exec(call.at(-1).font)[1]);
  assert.ok([...'очень длинное название приёма'].length * px * 0.6 <= 800 * 0.86 + 1e-6);
});

test('banner: a 12-letter vertical name and its second line stay on screen, at the left, right and centre', () => {
  for (const place of ['left', 'right', 'center']) {
    const s = stage({ block: { type: 'banner', text: 'Тёмный купол', sub: 'Купол закрыт', look: 'vertical', place, size: 1.4, dur: 1.6 } });
    s.at(1);
    const drawn = s.screen.ctx.calls.filter((c) => c[0] === 'fillText');
    assert.equal(drawn.length, 13, `${place}: every letter and the line`);
    for (const [, str, x, y, meta] of drawn) {
      const px = Number(/([\d.]+)px/.exec(meta.font)[1]);
      const width = [...str].length * px * 0.6;
      const left = meta.align === 'left' ? x : meta.align === 'right' ? x - width : x - width / 2;
      assert.ok(y - px / 2 >= 0 && y + px / 2 <= 600, `${place}: "${str}" at y ${y} with ${px}px`);
      assert.ok(left >= 0 && left + width <= 800, `${place}: "${str}" from x ${left} wide ${width}`);
    }
  }
});

test('text: the word pops over the target at its projected place and fades at the end', () => {
  const s = stage({ block: { type: 'text', text: 'в цель', on: 'target', dur: 1 } });
  s.at(0.5);
  const call = s.screen.ctx.calls.find((c) => c[0] === 'fillText');
  assert.equal(call[1], 'в цель');
  const moves = s.screen.ctx.calls.filter((c) => c[0] === 'translate');
  const top = s.screen.project(new THREE.Vector3(0, 2 + 0.3 + 2 * FT * 0.5, 6));
  near(moves[0][1], top.x, 1e-6);
  near(moves[0][2], top.y, 1e-6);
  near(call.at(-1).alpha, 1);
  s.at(0.85);
  near(s.screen.ctx.calls.find((c) => c[0] === 'fillText').at(-1).alpha, 0.5, 1e-6);
});

test('flash: power is capped at 0.3 on the soft level; the impact frame becomes a white fade', () => {
  const fill = (s) => s.screen.ctx.calls.find((c) => c[0] === 'fillRect');
  const full = stage({ block: { type: 'flash', power: 0.8, in: 0, out: 0, dur: 1, color: '#ff0000' } });
  full.at(0.5);
  near(fill(full).at(-1).alpha, 0.8);
  assert.equal(fill(full).at(-1).fill, '#ff0000');
  const soft = stage({ block: { type: 'flash', power: 0.8, in: 0, out: 0, dur: 1 }, level: 'soft' });
  soft.at(0.5);
  near(fill(soft).at(-1).alpha, 0.3);
  const impact = stage({ block: { type: 'flash', mode: 'impact', in: 0, out: 0, dur: 0.12 } });
  impact.at(0.05);
  assert.equal(impact.screen.impacts, 1);
  const softImpact = stage({ block: { type: 'flash', mode: 'impact', in: 0, out: 0, dur: 0.12 }, level: 'soft' });
  softImpact.at(0.05);
  assert.equal(softImpact.screen.impacts, 0);
  assert.equal(fill(softImpact).at(-1).fill, '#ffffff');
});

test('flash: the impact frame lasts at most 0.2 s; a vignette paints a gradient', () => {
  const long = stage({ block: { type: 'flash', mode: 'impact', in: 0, out: 0, dur: 1 } });
  long.at(0.5);
  assert.equal(long.screen.impacts, 0);
  const v = stage({ block: { type: 'flash', mode: 'vignette', in: 0, out: 0, dur: 1 } });
  v.at(0.5);
  assert.ok(v.screen.ctx.calls.some((c) => c[0] === 'stop'));
});

test('shake: within 2% of the smaller side, dies away with decay, none on the soft level', () => {
  const s = stage({ block: { type: 'shake', power: 1, dur: 1, decay: false } });
  s.at(0.33);
  const [[x, y]] = s.screen.shakes;
  assert.ok(Math.abs(x) <= 0.02 && Math.abs(y) <= 0.02 && (x !== 0 || y !== 0));
  const d = stage({ block: { type: 'shake', power: 1, dur: 1, decay: true } });
  d.at(0.999);
  assert.ok(Math.hypot(...d.screen.shakes[0]) < 1e-5);
  const soft = stage({ block: { type: 'shake' }, level: 'soft' });
  soft.at(0.1);
  assert.deepEqual(soft.screen.shakes, []);
});

test('grade: daylight and sky dim by dim x envelope and come back after', () => {
  const s = stage({ block: { type: 'grade', dim: 0.5, in: 0, out: 0, dur: 1, sky: true } });
  s.at(0.5);
  near(s.renderer.toneMappingExposure, 0.5);
  assert.equal(s.scene.background.getHexString(), new THREE.Color('#8090a0').multiplyScalar(0.5).getHexString());
  s.end();
  assertEmpty(s, 'grade');
});

test('sound: the preset plays once, with its gain, pitch and length', () => {
  const s = stage({ block: { type: 'sound', name: 'gong', gain: 0.5, pitch: -3 } });
  s.at(0);
  for (let i = 0; i < 6; i++) s.run(16);
  assert.deepEqual(s.sounds, [['gong', { gain: 0.5, pitch: -3, dur: 3 }]]);
});

test('sound: silent while scrubbing, and skipped when its moment is long past', () => {
  const s = stage({ block: { type: 'sound', name: 'boom', dur: 2 } });
  s.at(0.05);
  s.at(0.1);
  assert.deepEqual(s.sounds, []);
  const late = stage({ block: { type: 'sound', name: 'boom', dur: 2 } });
  late.at(0.5);
  late.run(16);
  late.run(16);
  assert.deepEqual(late.sounds, []);
});

test('low quality: no halos, particle counts x 0.4, plain patterns', () => {
  const s = stage({ block: { type: 'burst', glow: 1, sparks: 100, shape: 'ring' }, quality: 'low' });
  s.at(0.1);
  assert.equal(s.visible('fx-sprite').length, 0);
  assert.equal(s.visible('fx-particles')[0].geometry.instanceCount, 40);
  const p = stage({ block: { type: 'particles', count: 5 }, quality: 'low' });
  p.at(0.1);
  assert.equal(p.visible('fx-particles')[0].geometry.instanceCount, 4);
  const a = stage({ block: { type: 'area', shape: 'circle', pattern: 'sigil' }, quality: 'low' });
  a.at(0.5);
  const high = stage({ block: { type: 'area', shape: 'circle', pattern: 'sigil' } });
  high.at(0.5);
  const plain = (st) => st.visible('fx-disc')[0].material.uniforms.uPattern.value === st.prims.pattern('plain');
  assert.equal(plain(a), true);
  assert.equal(plain(high), false);
});

test('aura: follows its figurine when it is dragged during the effect', () => {
  const s = stage({ block: { type: 'aura', on: 'target', dur: 2 } });
  s.at(0.5);
  const shell = () => s.visible('fx-mesh-capsule')[0];
  near(shell().position.z, 6, 1e-9);
  s.actors.get('t').at = [3, 0, 2];
  s.at(0.6);
  near(shell().position.x, 3, 1e-9);
  near(shell().position.z, 2, 1e-9);
  near(shell().scale.y, 2 * 1.08, 1e-9, '1.08 x the height');
});

test('dome: a camera inside dims the scene and sees the closed wall; outside it does not', () => {
  const block = { type: 'dome', on: 'point', radius: 20, dur: 4, in: 0, out: 0, dim: 0.6 };
  const outside = stage({ block, point: [0, 0, 20] });
  outside.at(1);
  near(outside.renderer.toneMappingExposure, 1);
  assert.equal(outside.visible('fx-mesh-hemisphere').length, 1, 'only the shell from outside');
  const inside = stage({ block, point: [0, 0, 0] });
  inside.camera.position.set(0, 2, 1);
  inside.camera.updateMatrixWorld();
  inside.at(1);
  near(inside.renderer.toneMappingExposure, 0.4, 1e-9);
  assert.equal(inside.visible('fx-mesh-hemisphere').length, 2, 'shell and inner wall');
});

test('dome: the dimming inside follows the in/out envelope with any appear and vanish look', () => {
  const block = { type: 'dome', on: 'point', radius: 20, dur: 4, in: 1, out: 1, appear: 'weave', vanish: 'shatter', dim: 0.8 };
  const s = stage({ block, point: [0, 0, 0] });
  s.camera.position.set(0, 2, 1);
  s.camera.updateMatrixWorld();
  s.at(0.25);
  near(s.renderer.toneMappingExposure, 1 - 0.8 * 0.25, 1e-9, 'rising');
  s.at(2);
  near(s.renderer.toneMappingExposure, 1 - 0.8, 1e-9, 'held');
  s.at(3.5);
  near(s.renderer.toneMappingExposure, 1 - 0.8 * 0.5, 1e-9, 'falling');
});

test('shape: a pillar stands on the anchor, three times as high as wide, and sinks away', () => {
  const s = stage({ block: { type: 'shape', on: 'point', form: 'pillar', size: 4, in: 0, out: 0.5, vanish: 'sink', dur: 2, glow: 0 }, point: [2, 0, 3] });
  s.at(1);
  const pillar = s.visible('fx-mesh-cylinder')[0];
  near(pillar.position.x, 2, 1e-9);
  near(pillar.position.y, 0.03, 1e-9, 'on the feet part');
  near(pillar.scale.y, 12 * FT, 1e-9);
  near(pillar.scale.x, 2 * FT, 1e-9);
  s.at(1.9);
  assert.ok(s.visible('fx-mesh-cylinder')[0].position.y < 0, 'sinking');
});
