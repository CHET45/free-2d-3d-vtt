import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFx } from '../../../shared/fx/compile.ts';
import { inArea, resolveArea } from '../../../shared/fx/geometry.ts';
import type { ResolvedArea } from '../../../shared/fx/geometry.ts';
import type { FxBlock, Place, Resolved } from '../../../shared/fx/types.ts';
import type { Frame2d, Paint2d, Point2d } from '../code/types.ts';
import { aura, burst, light, particles } from './radial.ts';
import type { BlockEnv2d } from './types.ts';

type Radial = 'burst' | 'aura' | 'particles' | 'light';
const empty: Frame2d = { under: [], over: [], poses: [] };
const make = { burst, aura, particles, light };

function compiled<T extends Radial>(type: T, params = {}, seed = 12) {
  const timeline = compileFx({ blocks: [{ type, ...params } as FxBlock] }, {
    target: { kind: 'token' }, main: '#6faaff', targets: 1, seed,
  });
  const b = timeline.blocks[0];
  return { p: b.p as Resolved<T>, life: b.life, seed: timeline.instances[0].seed };
}

function environment(life: number, seed: number): BlockEnv2d {
  return {
    life, seed, quality: 'high',
    place: (p: Place) => ({ x: (p.base === 'caster' ? 2 : 12) + p.offset[0], z: 3 + p.offset[2] }),
    figure: (p: Place) => ({ id: p.base === 'caster' ? 'caster' : 'target', radius: 0.6, facing: 0 }),
  };
}

function effect<T extends Radial>(type: T, params = {}, overrides: Partial<BlockEnv2d> = {}, seed = 12) {
  const c = compiled(type, params, seed);
  const env = Object.assign(environment(c.life, c.seed), overrides);
  // The key and its compiled parameter view are paired by this helper's generic.
  const factory = make[type] as (e: BlockEnv2d, p: Resolved<T>) => ReturnType<typeof burst>;
  return { fx: factory(env, c.p), env, p: c.p };
}

const all = (frame: Frame2d): Paint2d[] => [...frame.under, ...frame.over];
function draw(frame: Frame2d, tag: string): Paint2d {
  const p = all(frame).find((p) => p.tag === tag);
  assert.ok(p, `missing ${tag}`);
  return p;
}
function centre(p: Paint2d): Point2d {
  assert.ok(p.kind !== 'path');
  return p.at;
}
function finite(v: unknown): void {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), `non-finite ${v}`);
  else if (v && typeof v === 'object') Object.values(v).forEach(finite);
}

test('burst consumes the compiler SI radius, easing and complete latched anchor', () => {
  let on = { x: 8, z: 9 };
  const { fx, p } = effect('burst', {
    dur: 1, radius: 10, sparks: 0, glow: 0, ease: 'linear', on: { at: 'target', offset: [2, 0, 3] },
  }, { place: (p) => ({ x: on.x + p.offset[0], z: on.z + p.offset[2] }) });
  const body = draw(fx.sample(0.5), 'burst-body');
  assert.ok(body.kind === 'ellipse');
  assert.equal(body.rx, 1.524);
  assert.deepEqual(body.at, { x: 8.6096, z: 9.9144 });
  assert.equal(p.radius, 3.048);
  on = { x: 100, z: 100 };
  assert.deepEqual(draw(fx.sample(0.5), 'burst-body'), body);
});

test('burst uses separate main and scorch lifetimes counted from the start', () => {
  const { fx, env } = effect('burst', { dur: 0.6, scorch: 2, sparks: 8 });
  assert.equal(env.life, 2);
  assert.ok(fx.sample(0.4).over.length > 0);
  const late = fx.sample(0.6);
  assert.equal(late.over.length, 0);
  assert.equal(late.under.length, 1);
  assert.equal(draw(late, 'scorch').alpha, 0.595);
  assert.ok(draw(fx.sample(1.9), 'scorch').alpha < draw(fx.sample(0.6), 'scorch').alpha);
  assert.deepEqual(fx.sample(2), empty);
  const short = effect('burst', { dur: 1.2, scorch: 0.5, sparks: 0 });
  assert.equal(short.fx.sample(0.5).under.some((p) => p.tag === 'scorch'), false);
  assert.ok(short.fx.sample(0.5).over.length > 0);
});

test('every burst shape is visible and implode reverses its expansion', () => {
  for (const shape of ['sphere', 'ring', 'column', 'shock', 'star']) {
    const params = { shape, dur: 1, sparks: 0, glow: 0, ease: 'linear' };
    const outward = effect('burst', params).fx;
    const inward = effect('burst', { ...params, implode: true }).fx;
    const a = all(outward.sample(0.25))[0];
    const b = all(outward.sample(0.75))[0];
    assert.ok(a && b, shape);
    const span = (p: Paint2d) => p.kind === 'path'
      ? Math.max(...p.points.map((q) => q.x)) - Math.min(...p.points.map((q) => q.x))
      : p.kind === 'arc' ? p.radius : p.rx;
    assert.ok(span(a) < span(b), shape);
    assert.ok(span(all(inward.sample(0.25))[0]) > span(all(inward.sample(0.75))[0]), shape);
  }
  const short = draw(effect('burst', { shape: 'column', height: 5, sparks: 0 }).fx.sample(0.2), 'burst-column');
  const tall = draw(effect('burst', { shape: 'column', height: 30, sparks: 0 }).fx.sample(0.2), 'burst-column');
  assert.notDeepEqual(short, tall);
});

test('a missing burst anchor is never replaced later; latched visible points survive removal', () => {
  const missing = effect('burst', {}, { place: () => null });
  missing.env.place = () => ({ x: 1, z: 1 });
  assert.deepEqual(missing.fx.sample(0.3), empty);
  const latched = effect('burst', { sparks: 0 });
  const before = latched.fx.sample(0.3);
  latched.env.place = () => null;
  assert.deepEqual(latched.fx.sample(0.3), before);
});

test('burst spread is seeded once and low quality retains the same spark geometry', () => {
  const params = { dur: 1, spread: 10, sparks: 40 };
  const high = effect('burst', params);
  const again = effect('burst', params);
  const low = effect('burst', params, { quality: 'low' });
  const other = effect('burst', params, {}, 13);
  assert.deepEqual(high.fx.sample(0.3), again.fx.sample(0.3));
  assert.notDeepEqual(high.fx.sample(0.3), other.fx.sample(0.3));
  const a = high.fx.sample(0.3).over.filter((p) => p.tag === 'burst-spark');
  const b = low.fx.sample(0.3).over.filter((p) => p.tag === 'burst-spark');
  assert.ok(b.length > 0 && b.length < a.length);
  assert.ok(b.every((p) => a.some((q) => JSON.stringify(p) === JSON.stringify(q))));
  const body = draw(high.fx.sample(0.3), 'burst-body');
  assert.ok(Math.hypot(centre(body).x - 12, centre(body).z - 3) <= 3.048);
});

test('aura follows a live figurine and feet anchor, respects its radius and toggles', () => {
  let shift = 0;
  const { fx, env } = effect('aura', { dur: 2, in: 0, out: 0, shell: false, motes: 0, size: 2 }, {
    place: (p) => p.part === 'feet' ? { x: 2 + shift, z: 3 } : null,
  });
  const ring = draw(fx.sample(0.6), 'aura-ring');
  assert.ok(ring.kind === 'arc');
  assert.equal(ring.radius, 1.92);
  shift = 5;
  assert.deepEqual(centre(draw(fx.sample(0.6), 'aura-ring')), { x: 7, z: 3 });
  assert.equal(fx.sample(0.6).over.length, 0);
  env.figure = () => null;
  assert.deepEqual(fx.sample(0.6), empty);
  const allOff = effect('aura', { shell: false, ring: false, motes: 0, glow: 0 });
  assert.deepEqual(allOff.fx.sample(0.5), empty);
});

test('aura cannot render for a point or a missing figure even when a place exists', () => {
  const { fx, env } = effect('aura', { in: 0 }, { figure: () => null });
  assert.deepEqual(fx.sample(0.4), empty);
  env.figure = () => ({ id: 'target', radius: 0.6, facing: 0 });
  assert.ok(all(fx.sample(0.4)).length > 0);
  env.place = () => null;
  assert.deepEqual(fx.sample(0.4), empty);
});

test('aura envelope reads mutable life and repeated mote samples are seek-independent', () => {
  const { fx, env } = effect('aura', { in: 0, out: 0.3, pulse: 3 }, { life: Infinity });
  const first = fx.sample(3600.25);
  assert.ok(all(first).length > 0);
  finite(first);
  fx.sample(0.9);
  fx.sample(15.8);
  assert.deepEqual(fx.sample(3600.25), first);
  env.life = 3601;
  assert.ok(Math.max(...all(fx.sample(3600.999)).map((p) => p.alpha)) < 0.01);
  assert.deepEqual(fx.sample(3601), empty);
});

test('aura low quality keeps a subset of the same seeded motes', () => {
  const params = { in: 0, out: 0, motes: 40 };
  const a = effect('aura', params).fx.sample(0.43).over.filter((p) => p.tag === 'aura-mote');
  const b = effect('aura', params, { quality: 'low' }).fx.sample(0.43).over.filter((p) => p.tag === 'aura-mote');
  assert.ok(b.length > 0 && b.length < a.length);
  assert.ok(b.every((p) => a.some((q) => JSON.stringify(p) === JSON.stringify(q))));
});

test('particles burst emits once and expires at particle life without extending block duration', () => {
  const { fx, env } = effect('particles', { mode: 'burst', dur: 2, life: 0.5, count: 10 });
  assert.equal(env.life, 2);
  assert.equal(fx.sample(0.25).over.length, 10);
  assert.deepEqual(fx.sample(0.5), empty);
  assert.deepEqual(fx.sample(1), empty);
});

test('particle birth times spread emission only over dur minus life', () => {
  const { fx } = effect('particles', { mode: 'rise', dur: 2, life: 0.5, count: 100, speed: 0 });
  const early = fx.sample(0.01).over.length;
  const middle = fx.sample(0.9).over.length;
  assert.ok(early < middle);
  assert.ok(middle > 0 && middle < 100);
  assert.ok(fx.sample(1.9).over.length > 0);
  assert.deepEqual(fx.sample(2), empty);
});

test('gather contracts, orbit turns, stream approaches its current destination', () => {
  const distance = (p: Paint2d, to: Point2d) => Math.hypot(centre(p).x - to.x, centre(p).z - to.z);
  const gather = effect('particles', { mode: 'gather', dur: 1, life: 1, count: 1 }).fx;
  assert.ok(distance(gather.sample(0.2).over[0], { x: 2, z: 3 }) > distance(gather.sample(0.7).over[0], { x: 2, z: 3 }));
  const orbit = effect('particles', { mode: 'orbit', dur: 1, life: 1, count: 1 }).fx;
  assert.notDeepEqual(centre(orbit.sample(0.2).over[0]), centre(orbit.sample(0.7).over[0]));
  const stream = effect('particles', { mode: 'stream', dur: 1, life: 1, count: 1 });
  assert.ok(distance(stream.fx.sample(0.2).over[0], { x: 12, z: 3 }) > distance(stream.fx.sample(0.8).over[0], { x: 12, z: 3 }));
  stream.env.place = (p) => ({ x: p.base === 'caster' ? 2 : 30, z: 3 });
  assert.ok(centre(stream.fx.sample(0.8).over[0]).x > 20);
});

test('rise and fall preserve map XZ while speed and gravity change bounded height cues', () => {
  for (const mode of ['rise', 'fall']) {
    const params = { mode, dur: 1, life: 1, count: 1, speed: 10 };
    const fx = effect('particles', params).fx;
    const a = fx.sample(0.2).over[0];
    const b = fx.sample(0.7).over[0];
    assert.deepEqual(centre(a), centre(b));
    const gravity = effect('particles', { ...params, gravity: 20 }).fx;
    assert.deepEqual(centre(gravity.sample(0.7).over[0]), centre(b));
    assert.notDeepEqual(gravity.sample(0.7).over[0], b);
    finite(gravity.sample(0.7));
  }
});

test('particle distribution uses exact resolved aimed geometry for circle, cone, line and rect', () => {
  const areas: ResolvedArea[] = [
    { shape: 'circle', c: [12, 0, 9], r: 3 },
    { shape: 'cone', apex: [10, 0, 3], dir: [0.6, 0.8], len: 5, half: Math.PI / 6 },
    { shape: 'line', from: [10, 0, 3], dir: [0.6, 0.8], len: 5, w: 1 },
    { shape: 'rect', c: [12, 0, 9], dir: [0.6, 0.8], len: 5, w: 1 },
  ];
  for (const area of areas) {
    const { fx } = effect('particles', { inArea: true, mode: 'rise', speed: 0, dur: 1, life: 1, count: 80 }, { area });
    const points = fx.sample(0.5).over;
    assert.equal(points.length, 80);
    assert.ok(points.every((p) => { const c = centre(p); return inArea(area, [c.x, 0, c.z], 0); }), area.shape);
  }
  const shared = resolveArea({ kind: 'point', area: { shape: 'circle', radius: 10 } }, [0, 0, 0], [8, 0, 9], 0);
  assert.ok(shared);
  const fx = effect('particles', { inArea: true, mode: 'rise', speed: 0, life: 1, dur: 1 }, { area: shared }).fx;
  assert.ok(fx.sample(0.5).over.every((p) => { const c = centre(p); return Math.hypot(c.x - 8, c.z - 9) <= 3.048; }));
});

test('particles follow on, ignore missing to outside stream, and never invent a stream endpoint', () => {
  for (const mode of ['burst', 'gather', 'rise', 'fall', 'orbit', 'stream']) {
    const { fx, env } = effect('particles', { mode, life: 1, dur: 1, count: 4 });
    assert.ok(fx.sample(0.3).over.length > 0);
    env.place = (p) => p.base === 'caster' ? { x: 2, z: 3 } : null;
    assert.equal(fx.sample(0.3).over.length > 0, mode !== 'stream');
    env.place = () => null;
    assert.deepEqual(fx.sample(0.3), empty);
  }
});

test('particles low quality thins one seed; every sprite produces finite geometry and stretch follows motion', () => {
  for (const sprite of ['dot', 'spark', 'flake', 'smoke', 'shard']) {
    const params = { sprite, mode: 'burst', dur: 1, life: 1, count: 40, stretch: 0.7 };
    const a = effect('particles', params).fx.sample(0.35).over;
    const b = effect('particles', params, { quality: 'low' }).fx.sample(0.35).over;
    assert.ok(b.length > 0 && b.length < a.length, sprite);
    assert.ok(b.every((p) => a.some((q) => JSON.stringify(p) === JSON.stringify(q))), sprite);
    finite(a);
  }
  const plain = effect('particles', { mode: 'burst', sprite: 'dot', stretch: 0, dur: 1, life: 1, count: 1 }).fx.sample(0.3);
  const stretched = effect('particles', { mode: 'burst', sprite: 'dot', stretch: 1, dur: 1, life: 1, count: 1 }).fx.sample(0.3);
  assert.notDeepEqual(plain, stretched);
});

test('light follows its anchor with finite bounded additive power and soft radial falloff', () => {
  const { fx, env, p } = effect('light', { dur: 2, in: 0, out: 0, radius: 30, power: 3 });
  const f = fx.sample(0.5);
  assert.equal(f.under.length, 1, 'one gradient replaces a stack of blurred discs');
  assert.ok(f.under[0].kind === 'ellipse' && f.under[0].soft);
  assert.equal(f.under[0].glow ?? 0, 0);
  assert.equal(f.over.length, 0);
  assert.equal(Math.max(...f.under.map((p) => { assert.ok(p.kind === 'ellipse'); return p.rx; })), p.radius);
  assert.equal(p.radius, 9.144);
  assert.ok(f.under.every((p) => p.blend === 'lighter' && p.alpha > 0 && p.alpha <= 1));
  finite(f);
  env.place = () => ({ x: 50, z: 60 });
  assert.deepEqual(centre(fx.sample(0.5).under[0]), { x: 50, z: 60 });
  env.place = () => null;
  assert.deepEqual(fx.sample(0.5), empty);
  assert.deepEqual(effect('light', { power: 0 }).fx.sample(0.2), empty);
  assert.ok(all(effect('light', { power: 3 }, { quality: 'low' }).fx.sample(0.2)).length > 0);
});

test('light flicker is seed-specific and seeking does not consume randomness', () => {
  const params = { dur: 2, in: 0, out: 0, flicker: 1 };
  const a = effect('light', params);
  const b = effect('light', params, {}, 13);
  const first = a.fx.sample(0.31);
  assert.notDeepEqual(first, a.fx.sample(0.39));
  assert.notDeepEqual(first, b.fx.sample(0.31));
  a.fx.sample(1.2);
  a.fx.sample(0.1);
  assert.deepEqual(first, a.fx.sample(0.31));
});

test('all radial blocks have half-open mutable expiry, deterministic seeks and finite output', () => {
  for (const type of ['burst', 'aura', 'particles', 'light'] as const) {
    const { fx, env } = effect(type, { dur: 2 });
    const first = fx.sample(0.3);
    assert.ok(all(first).length > 0, type);
    fx.sample(1.1);
    fx.sample(0.1);
    assert.deepEqual(fx.sample(0.3), first, type);
    for (const t of [0, 0.001, 0.3, 0.9, 1.99999]) finite(fx.sample(t));
    for (const t of [-1, NaN, Infinity, 2]) assert.deepEqual(fx.sample(t), empty, type);
    env.life = 0.4;
    assert.deepEqual(fx.sample(0.4), empty, type);
    assert.deepEqual(fx.sample(1), empty, type);
  }
});

test('reduced motion retains radial signs while freezing pulsing, flicker and particle travel', () => {
  const a = effect('aura', { dur: 2, in: 0, out: 0, pulse: 5 }, { reducedMotion: true }).fx;
  const l = effect('light', { dur: 2, in: 0, out: 0, flicker: 1 }, { reducedMotion: true }).fx;
  assert.deepEqual(a.sample(0.3), a.sample(0.7));
  assert.deepEqual(l.sample(0.3), l.sample(0.7));
  for (const mode of ['burst', 'gather', 'rise', 'fall', 'orbit', 'stream']) {
    const fx = effect('particles', { mode, dur: 1, life: 1, count: 1 }, { reducedMotion: true }).fx;
    assert.ok(fx.sample(0.3).over.length > 0, mode);
    assert.deepEqual(centre(fx.sample(0.3).over[0]), centre(fx.sample(0.7).over[0]), mode);
  }
});
