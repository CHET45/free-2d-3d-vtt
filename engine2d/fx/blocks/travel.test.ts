import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFx } from '../../../shared/fx/compile.ts';
import type { FxBlock, Resolved } from '../../../shared/fx/types.ts';
import type { Frame2d, Paint2d, Point2d } from '../code/types.ts';
import type { BlockEnv2d } from './types.ts';
import { beam, projectile, slash } from './travel.ts';

const empty: Frame2d = { under: [], over: [], poses: [] };
type Travel = 'projectile' | 'beam' | 'slash';
const factories = { projectile, beam, slash };
function fixture<K extends Travel>(kind: K, params: Record<string, unknown> = {}, seed = 12) {
  const timeline = compileFx({ blocks: [{ type: kind, ...params } as FxBlock] }, {
    target: { kind: 'token' }, main: '#6faaff', targets: 1, seed,
  });
  const block = timeline.blocks[0];
  const points: { caster: Point2d | null; target: Point2d | null } = {
    caster: { x: 2, z: 3 }, target: { x: 12, z: 3 },
  };
  const env: BlockEnv2d = {
    life: block.life, seed: timeline.instances[0].seed,
    place: (p) => p.base === 'caster' ? points.caster : points.target,
    figure: () => ({ id: 'token', radius: 0.6, facing: 0 }),
  };
  const p = block.p as unknown as Resolved<K>;
  return { env, p, points, block, create: () => factories[kind](env, p as never) };
}
function paint(frame: Frame2d, tag: string): Paint2d {
  const found = [...frame.under, ...frame.over].find((item) => item.tag === tag);
  assert.ok(found, `expected ${tag}`);
  return found;
}
function path(frame: Frame2d, tag: string) {
  const found = paint(frame, tag);
  assert.equal(found.kind, 'path');
  assert.ok(found.kind === 'path');
  return found;
}
function orb(frame: Frame2d) {
  const found = paint(frame, 'projectile-head');
  assert.ok(found.kind === 'ellipse');
  return found;
}
function near(actual: number, expected: number, eps = 1e-8) {
  assert.ok(Math.abs(actual - expected) < eps, `${actual} should be ${expected}`);
}
function distance(points: Point2d[]) {
  return points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.z - points[i].z), 0);
}

for (const facing of ['ground', 'aim'] as const) {
  test(`slash ${facing}: caster-centred cuts use the aim point independently of the centre`, () => {
    const f = fixture('slash', { on: 'caster', facing, angle: 0, curve: 0, dur: 1, length: 10 });
    f.points.caster = { x: 0, z: 0 };
    f.points.target = { x: 10, z: 0 };
    const fx = f.create();
    const cut = path(fx.sample(0.5), 'slash');
    near(cut.points[0].x, 0); near(cut.points[0].z, -1.524);
    near(cut.points.at(-1)!.x, 0); near(cut.points.at(-1)!.z, 1.524);
    f.points.caster!.x = 20; f.points.target!.z = 10;
    assert.deepEqual(path(fx.sample(0.5), 'slash'), cut, 'both aim frame and centre stay latched');
  });
}

test('slash uses the normalized host aim before area direction and preserves its offset centre', () => {
  const f = fixture('slash', { on: { at: 'target', offset: [0, 0, 10] }, facing: 'ground', angle: 0, curve: 0, dur: 1, length: 10 });
  f.env.forward = { x: 8, z: 0 };
  f.env.area = { shape: 'line', from: [0, 0, 0], dir: [0, 1], len: 10, w: 1 };
  f.env.place = (p) => {
    if (p.base === 'caster') return { x: 0, z: 0 };
    if (p.base === 'point') return { x: -10, z: 0 };
    if (p.base === 'target') return { x: p.offset[2], z: 10 + p.offset[0] };
    return null;
  };
  const fx = f.create();
  const cut = path(fx.sample(0.5), 'slash');
  near(cut.points[0].x, 3.048); near(cut.points[0].z, 8.476);
  near(cut.points.at(-1)!.x, 3.048); near(cut.points.at(-1)!.z, 11.524);
  f.env.forward.x = 0; f.env.forward.z = -5;
  assert.deepEqual(path(fx.sample(0.5), 'slash'), cut, 'the host aim is captured when the block starts');
});

test('slash falls through zero host aim to area, then aim point, then caster facing', () => {
  const f = fixture('slash', { on: 'target', facing: 'ground', angle: 0, curve: 0, dur: 1, length: 10 });
  f.env.forward = { x: 0, z: 0 };
  f.env.area = { shape: 'line', from: [0, 0, 0], dir: [0, 4], len: 10, w: 1 };
  let aim: Point2d | null = { x: 10, z: 0 };
  f.env.place = (p) => p.base === 'caster' ? { x: 0, z: 0 }
    : p.base === 'point' ? aim : p.base === 'target' ? { x: 5, z: 8 } : null;
  // The target token's facing is deliberately different from the caster's.
  f.env.figure = (p) => ({ id: p.base, radius: 0.6, facing: p.base === 'caster' ? Math.PI : Math.PI / 2 });
  let cut = path(f.create().sample(0.5), 'slash');
  near(cut.points[0].x, 6.524); near(cut.points[0].z, 8);
  near(cut.points.at(-1)!.x, 3.476); near(cut.points.at(-1)!.z, 8);
  f.env.area = null;
  cut = path(f.create().sample(0.5), 'slash');
  near(cut.points[0].x, 5); near(cut.points[0].z, 6.476);
  near(cut.points.at(-1)!.x, 5); near(cut.points.at(-1)!.z, 9.524);
  aim = null;
  cut = path(f.create().sample(0.5), 'slash');
  near(cut.points[0].x, 3.476); near(cut.points[0].z, 8);
  near(cut.points.at(-1)!.x, 6.524); near(cut.points.at(-1)!.z, 8);
});

for (const kind of ['projectile', 'beam', 'slash'] as const) {
  test(`${kind}: samples seek deterministically, clip at mutable life and never produce token poses`, () => {
    const f = fixture(kind, { dur: 1, ...(kind === 'projectile' ? { scatter: 2, sparks: 12 } : kind === 'beam' ? { jitter: 1 } : { randomAngle: 80, spread: 3 }) });
    const fx = f.create();
    const at = fx.sample(0.35);
    assert.ok(at.over.length + at.under.length > 0);
    assert.deepEqual(at.poses, []);
    fx.sample(0.7); fx.sample(0.1);
    assert.deepEqual(fx.sample(0.35), at);
    for (const t of [-1, Number.NaN, Infinity, f.env.life]) assert.deepEqual(fx.sample(t), empty);
    f.env.life = 0.3;
    assert.deepEqual(fx.sample(0.35), empty);
  });

  test(`${kind}: missing required anchors do not draw an invented effect`, () => {
    const f = fixture(kind);
    f.points.caster = null; f.points.target = null;
    const fx = f.create();
    assert.deepEqual(fx.sample(0.15), empty);
    f.points.caster = { x: 2, z: 3 }; f.points.target = { x: 12, z: 3 };
    if (kind !== 'beam') assert.deepEqual(fx.sample(0.15), empty, 'a missing launch anchor stays missing');
    else assert.ok(fx.sample(0.15).over.length > 0, 'live anchors can return');
  });
}

test('projectile fixes a copy of the launch, follows the target and lands at the compiler hit time', () => {
  const f = fixture('projectile', { dur: 1, fade: 0.4, trail: 0, glow: 0 });
  const fx = f.create();
  f.points.caster!.x = 102;
  near(orb(fx.sample(0)).at.x, 2);
  f.points.target!.x = 22;
  near(orb(fx.sample(0.5)).at.x, 12);
  assert.deepEqual(orb(fx.sample(f.block.hit!)).at, { x: 22, z: 3 });
  near(orb(fx.sample(1.2)).alpha, 0.5);
  assert.deepEqual(fx.sample(1.4), empty);
  f.points.target = null;
  assert.deepEqual(fx.sample(0.5), empty);
});

test('projectile uses metres for diameter and physical trail length', () => {
  const f = fixture('projectile', { dur: 1, size: 2, trail: 3, glow: 0 });
  const frame = f.create().sample(0.5);
  near(orb(frame).rx, 0.3048);
  near(distance(path(frame, 'projectile-trail').points), 0.9144);
});

test('projectile sideways bow alternates by repeat plus target parity, while arc swells only the picture', () => {
  const f = fixture('projectile', { dur: 1, curve: 4, arc: 0 });
  const a = orb(f.create().sample(0.5));
  near(a.at.x, 7); near(a.at.z, 3 + 1.2192);
  f.env.repeatIndex = 1;
  near(orb(f.create().sample(0.5)).at.z, 3 - 1.2192);
  f.env.targetIndex = 1;
  near(orb(f.create().sample(0.5)).at.z, 3 + 1.2192);
  const lob = fixture('projectile', { dur: 1, curve: 4, arc: 8 }).create().sample(0.5);
  assert.deepEqual(orb(lob).at, a.at);
  assert.ok(orb(lob).rx > a.rx);
});

test('projectile scatter and sparks are seed-stable and scatter stays within the compiled disc', () => {
  const make = (seed: number) => fixture('projectile', { dur: 1, scatter: 5, sparks: 20 }, seed);
  const a = make(9), b = make(9), c = make(10);
  assert.deepEqual(a.create().sample(0.75), b.create().sample(0.75));
  assert.notDeepEqual(a.create().sample(0.75), c.create().sample(0.75));
  const landing = orb(a.create().sample(1)).at;
  assert.ok(Math.hypot(landing.x - 12, landing.z - 3) <= 1.524);
  assert.ok(a.create().sample(0.75).over.some((p) => p.tag === 'projectile-spark'));
});

test('projectile honors every head shape and none leaves only its trail', () => {
  for (const shape of ['orb', 'bolt', 'shard', 'crescent', 'none']) {
    const frame = fixture('projectile', { shape, dur: 1, trail: 3 }).create().sample(0.5);
    assert.equal(frame.over.some((p) => p.tag === 'projectile-head'), shape !== 'none');
    assert.ok(frame.over.some((p) => p.tag === 'projectile-trail'));
  }
  assert.deepEqual(fixture('projectile', { shape: 'none', trail: 0, sparks: 0, light: false }).create().sample(0.2), empty);
});

test('beam follows both anchors, extends to the hit endpoint, and fades during out', () => {
  const f = fixture('beam', { dur: 1, extend: 0.4, out: 0.2, jitter: 0, ends: 'none' });
  const fx = f.create();
  let ray = path(fx.sample(0.2), 'beam');
  assert.deepEqual(ray.points[0], { x: 2, z: 3 });
  assert.deepEqual(ray.points.at(-1), { x: 7, z: 3 });
  f.points.caster!.z = 5; f.points.target!.z = 5;
  ray = path(fx.sample(f.block.hit!), 'beam');
  assert.deepEqual(ray.points[0], { x: 2, z: 5 });
  assert.deepEqual(ray.points.at(-1), { x: 12, z: 5 });
  near(path(fx.sample(0.9), 'beam').alpha, 0.5);
  f.points.target = null;
  assert.deepEqual(fx.sample(0.2), empty);
});

test('beam jitter changes on time steps, preserves endpoints and is seed-dependent', () => {
  const a = fixture('beam', { dur: 1, extend: 0, jitter: 1, ends: 'none' });
  const fx = a.create();
  const points = path(fx.sample(0.3), 'beam').points;
  assert.deepEqual(points[0], { x: 2, z: 3 });
  assert.deepEqual(points.at(-1), { x: 12, z: 3 });
  assert.deepEqual(path(fx.sample(0.31), 'beam').points, points);
  assert.notDeepEqual(path(fx.sample(0.4), 'beam').points, points);
  assert.notDeepEqual(path(fixture('beam', { extend: 0, jitter: 1 }, 19).create().sample(0.3), 'beam').points, points);
});

test('beam pulse uses hertz and end decorations respect extension', () => {
  const f = fixture('beam', { dur: 1, pulse: 1, width: 2, extend: 0.4, ends: 'ring' });
  const fx = f.create();
  near(path(fx.sample(0.25), 'beam').width, 0.6096 * 1.25);
  near(path(fx.sample(0.75), 'beam').width, 0.6096 * 0.75);
  assert.equal(fx.sample(0.2).over.some((p) => p.tag === 'beam-ring'), false);
  assert.ok(fx.sample(0.4).over.some((p) => p.tag === 'beam-ring'));
  const flare = fixture('beam', { ends: 'flare' }).create().sample(0.2);
  assert.equal(flare.over.filter((p) => p.tag === 'beam-flare').length, 2);
});

test('slash latches a copy of its centre, uses compiled radians, and draws before fading', () => {
  const f = fixture('slash', { dur: 1, angle: 90, curve: 0, length: 10, glow: 0, facing: 'camera', out: 0.2 });
  const fx = f.create();
  f.points.target!.x = 112;
  const early = path(fx.sample(0.1), 'slash');
  const full = path(fx.sample(0.4), 'slash');
  assert.ok(distance(early.points) < distance(full.points));
  near(full.points[0].x, 12); near(full.points[0].z, 3 + 1.524);
  near(full.points.at(-1)!.x, 12); near(full.points.at(-1)!.z, 3 - 1.524);
  near(path(fx.sample(0.9), 'slash').alpha, 0.5);
});

test('camera slash maps positive roll and curve towards screen up, as the 3D camera axes do', () => {
  for (const angle of [30, -35]) {
    const f = fixture('slash', { facing: 'camera', angle, curve: 0, randomAngle: 0, spread: 0, length: 10, dur: 1 });
    const cut = path(f.create().sample(0.5), 'slash');
    const roll = angle * Math.PI / 180;
    const half = 1.524;
    near(cut.points[0].x, 12 - Math.cos(roll) * half);
    near(cut.points[0].z, 3 + Math.sin(roll) * half);
    near(cut.points.at(-1)!.x, 12 + Math.cos(roll) * half);
    near(cut.points.at(-1)!.z, 3 - Math.sin(roll) * half);
  }
  const bent = fixture('slash', { facing: 'camera', angle: 0, curve: 1, randomAngle: 0, spread: 0, length: 10, dur: 1 });
  const cut = path(bent.create().sample(0.5), 'slash');
  near(cut.points[12].z, 3 - 3.048 / 4);
});

test('slash seeded spread and angle remain fixed, curve bends and facing uses map aim direction', () => {
  const f = fixture('slash', { dur: 1, randomAngle: 90, spread: 4 });
  assert.deepEqual(f.create().sample(0.5), f.create().sample(0.5));
  assert.notDeepEqual(f.create().sample(0.5), fixture('slash', { dur: 1, randomAngle: 90, spread: 4 }, 2).create().sample(0.5));
  const straight = path(fixture('slash', { angle: 0, curve: 0, facing: 'camera' }).create().sample(0.2), 'slash');
  const bent = path(fixture('slash', { angle: 0, curve: 1, facing: 'camera' }).create().sample(0.2), 'slash');
  assert.ok(bent.points.some((p) => p.z < straight.points[0].z));
  const g = fixture('slash', { dur: 1, angle: 0, curve: 0, facing: 'ground' });
  g.env.area = { shape: 'line', from: [2, 0, 3], dir: [1, 0], len: 10, w: 1 };
  const cut = path(g.create().sample(0.5), 'slash');
  near(cut.points[0].x, cut.points.at(-1)!.x);
  assert.ok(cut.points[0].z < cut.points.at(-1)!.z);
});

test('coincident anchors and negative arcs stay finite for every travel picture', () => {
  for (const kind of ['projectile', 'beam', 'slash'] as const) {
    const f = fixture(kind, kind === 'projectile' ? { arc: -30, curve: 3 } : kind === 'beam' ? { jitter: 1 } : { facing: 'aim', angle: 90 });
    f.points.target = { x: 2, z: 3 };
    const frame = f.create().sample(0.15);
    const walk = (value: unknown) => {
      if (typeof value === 'number') assert.ok(Number.isFinite(value));
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(frame);
    assert.ok(frame.over.length + frame.under.length > 0);
  }
});
