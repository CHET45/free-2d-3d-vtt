// One effect on its clock: instances live inside their windows in either direction of time, the caster track runs
// through the lead, a failing block is switched off, sounds fire once, and a stop leaves nothing behind.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createCastContext } from './context.ts';
import { createEffect } from './player.ts';
import { createPoses } from './poses.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const fig = (token, p, ry = 0, h = 1.7, r = 0.4) => ({ token, p, ry, h, r });
const place = (base, part = 'feet', offset = [0, 0, 0]) => ({ base, part, offset });
const COST = { draws: 0, particles: 0, lights: 0, voices: 0 };

function block(index, type, o = {}) {
  return {
    index, type, id: null, off: false, start: 0, hit: null, end: 1, life: 1, repeat: 1, every: 0.12, stagger: 0.08, fan: false,
    sfx: null, sfxAt: 0, p: {}, code: null, cost: COST, ...o,
  };
}
const inst = (b, t0, t1, o = {}) => ({ block: b, r: 0, f: -1, t0, t1, seed: 7, ...o });

function timeline(blocks, instances, o = {}) {
  return { blocks, instances, duration: Math.max(0, ...instances.map((i) => i.t1)), marks: {}, track: null, peak: COST, skipped: [], ...o };
}

function event(o = {}) {
  return {
    id: 'e1', at: 0, dur: 1, seed: 99, by: '', name: 'Тест', icon: { glyph: '✦', color: '#ffffff' }, kind: 'point', area: null,
    caster: fig('k', [0, 0, 0]), targets: [], picked: false, point: [0, 0, 10], face: null, move: null, committed: true,
    fx: { blocks: [] }, ...o,
  };
}

function actor(id, feet = [0, 0, 0], o = {}) {
  const writes = [];
  return {
    id, visible: true, height: 2, radius: 0.5, kind: 'pawn', writes, ry: 0,
    facing() {
      return this.ry;
    },
    feet(out) {
      return out.set(feet[0], feet[1], feet[2]);
    },
    pose() {
      const w = (name) => (...a) => writes.push([name, ...a]);
      return { carry: w('carry'), move: w('move'), turn: w('turn'), scale: w('scale'), fade: w('fade'), tint: w('tint'), hideChrome: w('hideChrome') };
    },
    ...o,
  };
}

function actorsOf(list) {
  const map = new Map(list.map((a) => [a.id, a]));
  return { handle: (id) => map.get(id) ?? null, handles: () => list, pick: () => null, mark: () => {} };
}

function fakePrims() {
  const out = new Set();
  const make = () => {
    const p = { object: new THREE.Mesh(), uniforms: { uAlpha: { value: 1 } } };
    out.add(p);
    return p;
  };
  return {
    out,
    sprite: make, particles: make, ribbon: make, disc: make, mesh: make,
    release: (p) => out.delete(p), paint: () => {}, pattern: () => null, used: () => ({}), setQuality: () => {}, prewarm: async () => {}, dispose: () => {},
  };
}

/** A block implementation that records what it is asked. */
function recorder(log, o = {}) {
  return (env) => {
    const name = `${env.block.type}#${env.inst.r}`;
    log.push(['create', name]);
    if (o.nullFor === name) return null;
    if (o.onCreate) o.onCreate(env);
    return {
      update(t, k) {
        log.push(['update', name, Math.round(t * 1000) / 1000, Math.round(k * 1000) / 1000]);
        if (o.onUpdate) o.onUpdate(env, t);
        if (o.throwFor === name) throw new Error('broken block');
      },
      release() {
        log.push(['release', name]);
      },
    };
  };
}

function setup(ev, tl, o = {}) {
  const log = [];
  const ended = [];
  const sounds = [];
  const poses = createPoses();
  const prims = o.prims ?? fakePrims();
  let clock = o.now ?? 0;
  const stats = { dropped: 0, errors: 0 };
  let level = o.level ?? 'full';
  const deps = {
    host: { shownAt: () => true },
    poses,
    prims,
    screen: {},
    grade: { push: () => ({ dim: 0, sky: false, release: () => log.push(['slot released']) }), apply() {}, dispose() {} },
    lights: { acquire: () => null, release() {}, size: 0, dispose() {} },
    audio: { play: (name, opts) => sounds.push([name, opts?.gain]), setVolume() {}, volume: () => 1, unlocked: true, dispose() {} },
    create: o.create ?? recorder(log, o),
    quality: () => 'high',
    level: () => level,
    stats,
    now: () => clock,
    onEnd: (e) => ended.push(e),
  };
  const cast = createCastContext(ev, tl);
  const effect = createEffect(ev, tl, cast, {
    manual: o.manual ?? false, actors: o.actors ?? actorsOf([]), sound: o.sound ?? true, loop: o.loop ?? false, rate: o.rate ?? 1,
    solo: o.solo ?? null, localStart: o.localStart ?? 0,
  }, deps);
  const frame = (ms, carries = true, turns = carries) => {
    clock = ms;
    poses.begin();
    const alive = effect.frame(ms, carries, turns);
    poses.end();
    return alive;
  };
  return { effect, log, ended, sounds, stats, frame, poses, prims, setLevel: (l) => (level = l), setNow: (ms) => (clock = ms) };
}

test('an instance is made when its window opens, updated with local time and k, and released when it closes', () => {
  const tl = timeline([block(0, 'burst', { life: 1 })], [inst(0, 0.5, 1.5)]);
  const { log, frame } = setup(event(), tl);
  frame(200);
  assert.deepEqual(log, []);
  frame(1000);
  frame(1250);
  frame(1600);
  assert.deepEqual(log, [['create', 'burst#0'], ['update', 'burst#0', 0.5, 0.5], ['update', 'burst#0', 0.75, 0.75], ['release', 'burst#0']]);
});

test('during the lead nothing is drawn', () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 0, 1)]);
  const { log, frame } = setup(event(), tl, { localStart: 300 });
  frame(100);
  assert.deepEqual(log, []);
  frame(400);
  assert.deepEqual(log[0], ['create', 'burst#0']);
});

test('actor blocks run before the others in the same frame', () => {
  const tl = timeline([block(0, 'burst'), block(1, 'strike')], [inst(0, 0, 1), inst(1, 0, 1)]);
  const { log, frame } = setup(event(), tl);
  frame(100);
  assert.deepEqual(log.filter((l) => l[0] === 'update').map((l) => l[1]), ['strike#0', 'burst#0']);
});

test('a manual effect starts held at 0, seeks in both directions and recreates what it passes again', () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 1, 2)]);
  const { effect, log, frame } = setup(event(), tl, { manual: true });
  frame(5000);
  assert.equal(effect.handle.time(), 0);
  effect.handle.seek(1.5);
  frame(5016);
  effect.handle.seek(0.5);
  frame(5032);
  effect.handle.seek(1.25);
  frame(5048);
  assert.deepEqual(log, [
    ['create', 'burst#0'], ['update', 'burst#0', 0.5, 0.5], ['release', 'burst#0'], ['create', 'burst#0'], ['update', 'burst#0', 0.25, 0.25],
  ]);
  effect.handle.seek(99);
  assert.equal(effect.handle.time(), 2, 'seek is clamped to the length');
});

test('resume advances a manual clock by rate; loop wraps around', () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 0, 2)]);
  const { effect, frame, ended } = setup(event(), tl, { manual: true, rate: 2, loop: true });
  frame(0);
  effect.handle.resume();
  frame(500);
  near(effect.handle.time(), 1);
  frame(1250);
  near(effect.handle.time(), 0.5);
  assert.deepEqual(ended, []);
});

test('a server effect ends after its length: everything released, done resolved, the runtime told', async () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 0, 1)]);
  const { effect, log, frame, ended } = setup(event(), tl);
  assert.equal(frame(500), true);
  assert.equal(frame(1200), false);
  assert.deepEqual(log.at(-1), ['release', 'burst#0']);
  assert.deepEqual(ended, [effect]);
  await effect.handle.done;
});

test('an effect joined late starts mid-timeline', () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 0, 2)]);
  const { log, frame } = setup(event(), tl, { localStart: -1500 });
  frame(0);
  assert.deepEqual(log, [['create', 'burst#0'], ['update', 'burst#0', 1.5, 0.75]]);
});

test('a block that throws is released and switched off; the rest goes on and the error is counted', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const tl = timeline([block(0, 'burst'), block(1, 'beam')], [inst(0, 0, 1), inst(1, 0, 1)]);
  const { log, frame, stats } = setup(event(), tl, { throwFor: 'burst#0' });
  frame(100);
  frame(200);
  assert.equal(stats.errors, 1);
  assert.equal(log.filter((l) => l[1] === 'burst#0' && l[0] === 'update').length, 1);
  assert.ok(log.some((l) => l[0] === 'release' && l[1] === 'burst#0'));
  assert.equal(log.filter((l) => l[1] === 'beam#0' && l[0] === 'update').length, 2);
  assert.equal(warn.mock.callCount(), 1);
});

test('a block that draws nothing is counted as dropped and not asked again', () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 0, 1)]);
  const { log, frame, stats } = setup(event(), tl, { nullFor: 'burst#0' });
  frame(100);
  frame(200);
  assert.equal(stats.dropped, 1);
  assert.deepEqual(log, [['create', 'burst#0']]);
});

test('level off keeps only blocks marked info; solo keeps one block', () => {
  const tl = timeline([block(0, 'burst'), block(1, 'banner'), block(2, 'area')], [inst(0, 0, 1), inst(1, 0, 1), inst(2, 0, 1)]);
  const off = setup(event(), tl, { level: 'off' });
  off.frame(100);
  assert.deepEqual(off.log.filter((l) => l[0] === 'create').map((l) => l[1]), ['banner#0', 'area#0']);
  const solo = setup(event(), tl, { solo: 2 });
  solo.frame(100);
  assert.deepEqual(solo.log.filter((l) => l[0] === 'create').map((l) => l[1]), ['area#0']);
});

test('an sfx fires once as its moment is crossed, at 0.7, and not when the moment is long past', () => {
  const tl = timeline([block(0, 'burst', { sfx: 'boom', sfxAt: 0.2 }), block(1, 'beam', { sfx: 'zap', sfxAt: 0 })], [inst(0, 0, 1), inst(1, 0, 1)]);
  const { frame, sounds } = setup(event(), tl, { localStart: -500 });
  frame(0);
  frame(16);
  frame(32);
  assert.deepEqual(sounds, [], 'joined 0.5 s in: both moments are too far behind');
  const fresh = setup(event(), tl);
  fresh.frame(0);
  fresh.frame(100);
  fresh.frame(250);
  fresh.frame(300);
  assert.deepEqual(fresh.sounds, [['zap', 0.7], ['boom', 0.7]]);
});

test('nothing sounds while a manual effect is held, or with sound off', () => {
  const tl = timeline([block(0, 'burst', { sfx: 'boom', sfxAt: 0 })], [inst(0, 0, 1)]);
  const held = setup(event(), tl, { manual: true });
  held.effect.handle.seek(0.05);
  held.frame(10);
  assert.deepEqual(held.sounds, []);
  const quiet = setup(event(), tl, { sound: false });
  quiet.frame(10);
  assert.deepEqual(quiet.sounds, []);
});

test('the sound a block plays goes through the same gate', () => {
  const tl = timeline([block(0, 'sound')], [inst(0, 0, 1)]);
  const onUpdate = (env) => env.audio.play('chime');
  const held = setup(event(), tl, { manual: true, onUpdate });
  held.effect.handle.seek(0.1);
  held.frame(10);
  assert.deepEqual(held.sounds, []);
  const live = setup(event(), tl, { onUpdate });
  live.frame(10);
  assert.deepEqual(live.sounds, [['chime', undefined]]);
});

test('stop without a fade ends at once; with a fade world blocks fade and the rest goes', async () => {
  const tl = timeline([block(0, 'burst'), block(1, 'banner')], [inst(0, 0, 2), inst(1, 0, 2)]);
  const prims = fakePrims();
  let sprite = null;
  const s = setup(event(), tl, {
    prims,
    onCreate: (env) => {
      if (env.block.type === 'burst') sprite = env.prims.sprite();
    },
    onUpdate: (env) => {
      if (env.block.type === 'burst') sprite.uniforms.uAlpha.value = 0.8;
    },
  });
  s.frame(500);
  s.effect.stop(150);
  assert.ok(s.log.some((l) => l[0] === 'release' && l[1] === 'banner#0'), 'screen blocks go at once');
  s.frame(575);
  near(sprite.uniforms.uAlpha.value, 0.4);
  const frozen = s.log.filter((l) => l[0] === 'update' && l[1] === 'burst#0').at(-1);
  assert.equal(frozen[2], 0.5, 'time stands still while fading');
  assert.equal(s.frame(700), false);
  assert.equal(prims.out.size, 0, 'the forgotten sprite is released for the block');
  await s.effect.handle.done;

  const now = setup(event(), tl);
  now.frame(500);
  now.effect.handle.stop();
  assert.deepEqual(now.ended, [now.effect]);
});

test('the caster turns to the aim for the whole cast, a standee does not', () => {
  const tl = timeline([], [], { duration: 1 });
  const pawn = actor('k');
  const s = setup(event({ face: 1 }), tl, { actors: actorsOf([pawn]) });
  s.frame(100);
  assert.deepEqual(pawn.writes.find((w) => w[0] === 'turn'), ['turn', 1]);
  const card = actor('k', [0, 0, 0], { kind: 'standee' });
  const t = setup(event({ face: 1 }), tl, { actors: actorsOf([card]) });
  t.frame(100);
  assert.ok(!card.writes.some((w) => w[0] === 'turn' && w[1] !== 0), 'the card keeps facing the camera');
});

test('without the track the effect leaves the caster alone', () => {
  const tl = timeline([], [], { duration: 1 });
  const pawn = actor('k');
  const s = setup(event({ face: 1 }), tl, { actors: actorsOf([pawn]) });
  s.frame(100, false);
  assert.deepEqual(pawn.writes, []);
});

test('an effect draws only the terms of the track it owns', () => {
  const track = { t0: 0, t1: 1, mode: 'run', arc: 0, ease: 'linear' };
  const tl = timeline([], [], { duration: 2, track });
  const ev = event({ move: { from: [0, 0, 0], to: [0, 0, 10] }, face: 1 });
  const carried = actor('k', [0, 0, 10]);
  const c = setup(ev, tl, { actors: actorsOf([carried]) });
  c.frame(500, true, false);
  near(carried.writes.find((w) => w[0] === 'carry')[3], -5);
  assert.ok(!carried.writes.some((w) => w[0] === 'turn' && w[1] !== 0), 'the facing belongs to another cast');
  const turned = actor('k', [0, 0, 10]);
  const t = setup(ev, tl, { actors: actorsOf([turned]) });
  t.frame(500, false, true);
  assert.deepEqual(turned.writes.find((w) => w[0] === 'turn'), ['turn', 1]);
  assert.ok(!turned.writes.some((w) => w[0] === 'carry' && (w[1] !== 0 || w[2] !== 0 || w[3] !== 0)), 'the travel belongs to another cast');
});

test('a relocating caster is carried along the track from the lead on; committed, it rests where the store put it', () => {
  const track = { t0: 0.5, t1: 1, mode: 'run', arc: 0, ease: 'linear' };
  const tl = timeline([], [], { duration: 2, track });
  const ev = event({ move: { from: [0, 0, 0], to: [0, 0, 10] }, face: 0 });
  const k = actor('k', [0, 0, 10]);
  const s = setup(ev, tl, { actors: actorsOf([k]), localStart: 300 });
  s.frame(100);
  assert.deepEqual(k.writes.find((w) => w[0] === 'carry'), ['carry', 0, 0, -10], 'in the lead: drawn at the start');
  k.writes.length = 0;
  s.frame(1050);
  const carry = k.writes.find((w) => w[0] === 'carry');
  near(carry[3], -5);
  k.writes.length = 0;
  s.frame(1500);
  assert.deepEqual(k.writes.find((w) => w[0] === 'carry'), ['carry', 0, 0, 0]);
});

test('a dry preview keeps the caster at the destination until it ends; a blink hides it in the middle', () => {
  const tl = timeline([], [], { duration: 2, track: { t0: 0, t1: 1, mode: 'blink', arc: 0, ease: 'linear' } });
  const ev = event({ move: { from: [0, 0, 0], to: [4, 0, 0] }, committed: false });
  const k = actor('k', [0, 0, 0]);
  const s = setup(ev, tl, { actors: actorsOf([k]) });
  s.frame(500);
  assert.ok(k.writes.some((w) => w[0] === 'fade' && w[1] === 0));
  assert.ok(k.writes.some((w) => w[0] === 'hideChrome'));
  k.writes.length = 0;
  s.frame(1500);
  assert.deepEqual(k.writes.find((w) => w[0] === 'carry'), ['carry', 4, 0, 0]);
});

test('anchors: live figurines with this frame\'s pose, event positions without them, parts and the aim frame', () => {
  const tl = timeline([block(0, 'burst'), block(1, 'strike')], [inst(1, 0, 1), inst(0, 0, 1, { f: 0 })]);
  const target = actor('t', [5, 0, 0]);
  const caster = actor('k', [1, 0, 0]);
  const got = {};
  const ev = event({ kind: 'token', targets: [fig('t', [9, 0, 9], 0, 1.5), fig('gone', [3, 0, 3], 0, 1.5)], point: [0, 0, 10] });
  const s = setup(ev, tl, {
    actors: actorsOf([caster, target]),
    onUpdate: (env) => {
      const v = new THREE.Vector3();
      if (env.block.type === 'strike') {
        env.pose('k').offset.set(0, 0, 1);
        return;
      }
      got.caster = env.place(place('caster', 'feet'), v).toArray();
      got.casterTop = env.place(place('caster', 'top'), v).toArray();
      got.target = env.place(place('target', 'center'), v).toArray();
      got.targets = env.place(place('targets', 'head'), v).toArray();
      got.point = env.place(place('point', 'feet', [1, 0, 2]), v).toArray();
      got.fig = env.figure(place('targets'));
      got.ground = env.figure(place('point'));
      got.missing = env.pose('nobody');
    },
  });
  s.frame(100);
  const r = (a) => a.map((x) => Math.round(x * 1000) / 1000);
  assert.deepEqual(r(got.caster), [1, 0.03, 1], 'feet plus this frame\'s offset');
  assert.deepEqual(r(got.casterTop), [1, 2.3, 1], 'top: the live height plus 0.3 m');
  assert.deepEqual(r(got.target), [5, 1.1, 0], 'the picked figurine, 0.55 of its live height');
  assert.deepEqual(r(got.targets), [5, 1.84, 0]);
  assert.deepEqual(r(got.point), [-1, 0.03, 12], 'offset [right, up, forward]: forward is +z here, right is -x');
  assert.equal(got.fig.token, 't');
  assert.equal(got.fig.actor, target);
  assert.equal(got.fig.height, 2);
  assert.equal(got.ground, null);
  assert.equal(got.missing, null);
});

test('a figurine missing on this screen is drawn at its position from the event', () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 0, 1, { f: 1 })]);
  let at = null;
  let info = null;
  const ev = event({ kind: 'token', targets: [fig('t', [9, 0, 9]), fig('gone', [3, 0, 3], 0, 1.5, 0.6)] });
  const s = setup(ev, tl, {
    onUpdate: (env) => {
      at = env.place(place('targets', 'center'), new THREE.Vector3()).toArray();
      info = env.figure(place('targets'));
    },
  });
  s.frame(100);
  assert.deepEqual(at.map((x) => Math.round(x * 1000) / 1000), [3, 0.825, 3]);
  assert.deepEqual(info, { token: 'gone', actor: null, height: 1.5, radius: 0.6 });
});

test('a latched anchor keeps the point it had when the instance started', () => {
  const tl = timeline([block(0, 'burst', { p: { on: place('caster', 'feet') } })], [inst(0, 0, 1)]);
  const feet = [0, 0, 0];
  const caster = actor('k', feet, { feet: (out) => out.set(feet[0], feet[1], feet[2]) });
  const seen = [];
  const s = setup(event(), tl, {
    actors: actorsOf([caster]),
    onUpdate: (env) => seen.push(env.place(env.block.p.on, new THREE.Vector3()).x),
  });
  s.frame(100);
  feet[0] = 5;
  s.frame(200);
  assert.deepEqual(seen, [0, 0]);
});

test('every instance gets its own seeded rand, the same each time it is made', () => {
  const tl = timeline([block(0, 'burst')], [inst(0, 0, 1, { seed: 42 })], { duration: 2 });
  const rolls = [];
  const s = setup(event(), tl, { manual: true, onCreate: (env) => rolls.push(env.rand()) });
  s.effect.handle.seek(0.5);
  s.frame(1);
  s.effect.handle.seek(1.5);
  s.frame(2);
  s.effect.handle.seek(0.5);
  s.frame(3);
  assert.equal(rolls.length, 2);
  assert.equal(rolls[0], rolls[1]);
});

test('grade slots a block forgets are released with it', () => {
  const tl = timeline([block(0, 'grade')], [inst(0, 0, 1)]);
  const s = setup(event(), tl, { onCreate: (env) => env.grade.push() });
  s.frame(100);
  s.frame(1200);
  assert.ok(s.log.some((l) => l[0] === 'slot released'));
});

test('a block that lasts is left to the lasting layer in a real cast, and plays its own length in a preview', () => {
  const lasts = { until: 'turn', defense: null, turns: 1 };
  const tl = timeline([block(0, 'burst'), block(1, 'code', { lasts })], [inst(0, 0, 1), inst(1, 0, 1)]);
  const real = setup(event({ committed: true }), tl);
  real.frame(100);
  assert.deepEqual(real.log.filter((l) => l[0] === 'create').map((l) => l[1]), ['burst#0']);
  const preview = setup(event({ committed: false }), tl);
  preview.frame(100);
  assert.deepEqual(preview.log.filter((l) => l[0] === 'create').map((l) => l[1]).sort(), ['burst#0', 'code#0']);
});
