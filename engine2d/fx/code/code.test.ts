import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFx } from '../../../shared/fx/compile.ts';
import type { CompiledBlock } from '../../../shared/fx/compile.ts';
import type { FxBlock, Place } from '../../../shared/fx/types.ts';
import { createCodeFx2d } from './index.ts';
import type { CodeEnv2d, Frame2d, Point2d } from './types.ts';

function block(effect: string, params = {}, dur?: number): CompiledBlock {
  return compileFx({ blocks: [{ type: 'code', effect, params, ...(dur === undefined ? {} : { dur }) } as FxBlock] }, {
    target: { kind: 'token' }, main: '#6faaff', targets: 1, seed: 12,
  }).blocks[0];
}

const caster: Point2d = { x: 2, z: 3 };
const target: Point2d = { x: 7, z: 3 };
function environment(life: number): CodeEnv2d {
  return {
    life, seed: 12,
    place: (p: Place) => p.base === 'caster' ? { ...caster } : { ...target },
    figure: (p: Place) => ({ id: p.base === 'caster' ? 'caster' : 'target', radius: 0.6, facing: Math.PI / 2 }),
  };
}

function effect(id: string, params = {}, life?: number, env?: CodeEnv2d) {
  const b = block(id, params);
  const fx = createCodeFx2d(b, env ?? environment(life ?? b.life));
  assert.ok(fx);
  return fx;
}

const empty: Frame2d = { under: [], over: [], poses: [] };

test('a switched-off block falls back to the caller, without a fake effect', () => {
  const b = block('dance');
  b.off = true;
  assert.equal(createCodeFx2d(b, environment(6)), null);
});

for (const id of ['contour', 'dance', 'handgun', 'ink-portal', 'spectral-claw']) {
  test(`${id}: seek is independent of the order of previous samples and follows live anchors`, () => {
    const b = block(id);
    let shift = 0;
    const env = environment(b.life);
    const basePlace = env.place;
    env.place = (p) => { const at = basePlace(p); return at && { x: at.x + shift, z: at.z }; };
    const fx = effect(id, {}, undefined, env);
    const first = fx.sample(0.52);
    assert.ok(first.under.length + first.over.length > 0);
    fx.sample(0.9);
    fx.sample(0.1);
    assert.deepEqual(fx.sample(0.52), first);
    shift = 10;
    assert.notDeepEqual(fx.sample(0.52), first);
    assert.deepEqual(fx.sample(-0.1), empty);
    assert.deepEqual(fx.sample(b.life), empty);
    assert.deepEqual(fx.sample(Number.NaN), empty);
    env.place = () => null;
    assert.deepEqual(fx.sample(0.52), empty);
  });
}

for (const id of ['contour', 'dance']) {
  test(`${id}: lasting view survives late joins and fades when the host sets removal time`, () => {
    const env = environment(Infinity);
    const fx = effect(id, {}, undefined, env);
    const late = fx.sample(3600.25);
    assert.ok(late.under.length + late.over.length > 0);
    assert.doesNotMatch(JSON.stringify(late), /null/);
    env.life = 3601;
    const fading = fx.sample(3600.99);
    assert.ok(Math.max(...[...fading.under, ...fading.over].map((p) => p.alpha)) < 0.01);
    assert.deepEqual(fx.sample(3601), empty);
  });
}

test('contour uses the actual token radius and compiled width in metres', () => {
  const frame = effect('contour', { width: 1, pulse: 0, speed: 0 }).sample(2);
  const rim = frame.over.find((p) => p.kind === 'arc');
  assert.ok(rim && rim.kind === 'arc');
  assert.equal(rim.width, 0.3048);
  assert.equal(rim.radius, 0.6 + 0.3048 / 2);
});

test('dance uses compiled radians, can disable spin/sparks, and never moves the model', () => {
  const frame = effect('dance', { sway: 30, spin: 0, bounce: 0, sparks: 0, tempo: 1, in: 0, out: 0 }).sample(0.5);
  assert.equal(frame.poses.length, 1);
  assert.ok(Math.abs(frame.poses[0].rotation + Math.PI / 6) < 1e-10);
  assert.deepEqual(frame.poses[0].offset, { x: 0, z: 0 });
  assert.deepEqual(caster, { x: 2, z: 3 });
  assert.equal(frame.over.length, 0);
});

test('dance Canvas spin preserves the positive 3D yaw direction at a nonzero facing', () => {
  const facing = Math.PI / 4;
  const env = environment(Infinity);
  env.figure = () => ({ id: 'caster', radius: 0.6, facing });
  const fx = effect('dance', { sway: 0, spin: 4, bounce: 0, sparks: 0, tempo: 1, in: 0, out: 0 }, undefined, env);
  const rotation = fx.sample(2.5).poses[0].rotation;
  const phase = 0.25;
  const yaw = 2 * Math.PI * phase * phase * (3 - 2 * phase);
  const x = Math.sin(facing) * Math.cos(rotation) - Math.cos(facing) * Math.sin(rotation);
  const z = Math.sin(facing) * Math.sin(rotation) + Math.cos(facing) * Math.cos(rotation);
  assert.ok(Math.abs(x - Math.sin(facing + yaw)) < 1e-10);
  assert.ok(Math.abs(z - Math.cos(facing + yaw)) < 1e-10);
  assert.ok(Math.abs(rotation + yaw) < 1e-10);
});

test('handgun aligns the tracer with the shot and repeats at fire + n * every', () => {
  const fx = effect('handgun', { fire: 0.4, shots: 3, every: 0.2 });
  assert.equal(fx.sample(0.39).over.filter((p) => p.tag === 'tracer').length, 0);
  for (const t of [0.43, 0.63, 0.83]) {
    const tracer = fx.sample(t).over.find((p) => p.tag === 'tracer');
    assert.ok(tracer && tracer.kind === 'path');
    assert.ok(tracer.points.every((p) => p.z === 3));
    assert.ok(tracer.points.every((p) => p.x > 2 && p.x <= 7));
  }
  assert.equal(fx.sample(1.05).over.filter((p) => p.tag === 'tracer').length, 0);
});

test('handgun has deterministic sparks for one seed and a different pattern for another', () => {
  const a = environment(1.2);
  const b = environment(1.2);
  b.seed = 13;
  assert.notDeepEqual(effect('handgun', {}, undefined, a).sample(0.6), effect('handgun', {}, undefined, b).sample(0.6));
  assert.deepEqual(effect('handgun', {}, undefined, a).sample(0.6), effect('handgun', {}, undefined, a).sample(0.6));
});

test('portal in/out changes only the temporary pose and restores it after expiry', () => {
  const enter = effect('ink-portal', { pass: 'in' });
  const exit = effect('ink-portal', { pass: 'out' });
  assert.equal(enter.sample(1.5).poses[0].opacity, 0);
  assert.equal(exit.sample(0).poses[0].opacity, 0);
  assert.equal(exit.sample(1.5).poses[0].opacity, 1);
  assert.deepEqual(enter.sample(2.4), empty);
  assert.deepEqual(exit.sample(2.4), empty);
});

test('a point portal has no invented token pose, and frame=false removes its frame', () => {
  const env = environment(2.4);
  env.figure = () => null;
  const fx = effect('ink-portal', { on: 'point', pass: 'in', frame: false }, undefined, env);
  assert.equal(fx.sample(1).poses.length, 0);
  assert.equal(fx.sample(1).under.some((p) => p.tag === 'portal-frame'), false);
});

test('spectral claw reveals three scratches at the configured strike, on the target', () => {
  const fx = effect('spectral-claw', { strike: 0.7 }, 2);
  assert.equal(fx.sample(0.6).over.filter((p) => p.tag === 'scratch').length, 0);
  const scratches = fx.sample(0.73).over.filter((p) => p.tag === 'scratch');
  assert.equal(scratches.length, 3);
  assert.ok(scratches.every((p) => p.kind === 'path' && p.points.some((v) => Math.abs(v.x - 7) < 1)));
  assert.equal(fx.sample(1.26).over.filter((p) => p.tag === 'scratch').length, 0);
});

test('reduced motion keeps effect signs while removing token sway, spin and recoil', () => {
  for (const id of ['dance', 'handgun']) {
    const env = environment(6);
    env.reducedMotion = true;
    const f = effect(id, {}, undefined, env).sample(id === 'handgun' ? 0.5 : 2);
    assert.equal(f.poses.length, 0);
    assert.ok(f.under.length + f.over.length > 0);
  }
});

test('a handgun with no source or target stays empty rather than inventing a muzzle or destination', () => {
  const env = environment(2);
  env.place = (p) => p.base === 'caster' ? null : { ...target };
  assert.deepEqual(effect('handgun', {}, undefined, env).sample(0.55), empty);
  env.place = (p) => p.base === 'caster' ? { ...caster } : null;
  assert.deepEqual(effect('handgun', {}, undefined, env).sample(0.55), empty);
});

test('claws remain on a visible target with safe local direction when their source is unavailable', () => {
  const env = environment(2);
  env.place = (p) => p.base === 'caster' ? null : { ...target };
  env.figure = () => null;
  const fx = effect('spectral-claw', { strike: 0.5 }, undefined, env);
  const frame = fx.sample(0.55);
  const scratches = frame.over.filter((p) => p.tag === 'scratch');
  assert.equal(scratches.length, 3);
  for (const drawing of [...frame.under, ...frame.over]) {
    assert.ok(drawing.kind === 'path');
    assert.ok(drawing.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z) && Math.hypot(p.x - 7, p.z - 3) < 2));
  }
  fx.sample(0.8);
  assert.deepEqual(fx.sample(0.55), frame);
  env.place = () => null;
  assert.deepEqual(fx.sample(0.55), empty);
});

test('low quality thins the same seeded particle pattern without moving the retained sparks', () => {
  for (const id of ['dance', 'handgun']) {
    const high = environment(6);
    const low = environment(6);
    low.quality = 'low';
    const a = effect(id, {}, undefined, high).sample(0.62).over;
    const b = effect(id, {}, undefined, low).sample(0.62).over;
    assert.ok(b.length < a.length);
    const withoutGlow = ({ glow: _glow, ...draw }: typeof a[number]) => draw;
    assert.ok(b.every((draw) => a.some((original) => JSON.stringify(withoutGlow(draw)) === JSON.stringify(withoutGlow(original)))));
  }
});

for (const id of ['contour', 'dance']) {
  test(`${id}: low quality removes glow from every lasting-effect drawing`, () => {
    const low = environment(Infinity); low.quality = 'low';
    const high = environment(Infinity); high.quality = 'high';
    const a = effect(id, {}, undefined, low).sample(2);
    const b = effect(id, {}, undefined, high).sample(2);
    assert.ok([...a.under, ...a.over].length > 0);
    assert.ok([...a.under, ...a.over].every((p) => (p.glow ?? 0) === 0));
    assert.ok([...b.under, ...b.over].some((p) => (p.glow ?? 0) > 0));
  });
}

test('stationary contour and reduced-motion dance keep the same drawing at different lasting times', () => {
  const c = effect('contour', { speed: 0, pulse: 0, in: 0 }, Infinity);
  assert.deepEqual(c.sample(2), c.sample(200));
  const env = environment(Infinity);
  env.reducedMotion = true;
  const d = effect('dance', { in: 0 }, undefined, env);
  assert.deepEqual(d.sample(2), d.sample(200));
});

test('portal at a hand uses the shared hand offset, and visual pose is absent when pass=none', () => {
  const fx = effect('ink-portal', { hand: true, back: 0, pass: 'none' });
  const f = fx.sample(1);
  const wash = f.over.find((p) => p.tag === 'portal-wash');
  assert.ok(wash && wash.kind === 'ellipse');
  assert.ok(Math.abs(wash.at.x - 2.2) < 1e-10);
  assert.ok(Math.abs(wash.at.z - 3.25) < 1e-10);
  assert.equal(f.poses.length, 0);
});

test('every hand portal paint stays above the token, while floor portals stay below it', () => {
  const hand = effect('ink-portal', { hand: true, frame: true, pass: 'none' }).sample(1);
  const floor = effect('ink-portal', { hand: false, frame: true, pass: 'none' }).sample(1);
  assert.equal(hand.under.length, 0);
  assert.deepEqual(hand.over.map((p) => p.tag).sort(), ['portal', 'portal-frame', 'portal-wash']);
  assert.equal(floor.over.length, 0);
  assert.deepEqual(floor.under.map((p) => p.tag).sort(), ['portal', 'portal-frame', 'portal-wash']);
});

test('portal blot, wash and frame rotate together with facing, including their tall axis', () => {
  const a = environment(2.4); a.figure = () => ({ id: 'caster', radius: 0.6, facing: 0 });
  const b = environment(2.4); b.figure = () => ({ id: 'caster', radius: 0.6, facing: Math.PI / 2 });
  const first = effect('ink-portal', { tall: 2, frame: true, back: 0, pass: 'none' }, undefined, a).sample(1);
  const turned = effect('ink-portal', { tall: 2, frame: true, back: 0, pass: 'none' }, undefined, b).sample(1);
  for (const tag of ['portal', 'portal-frame']) {
    const from = first.under.find((p) => p.tag === tag);
    const to = turned.under.find((p) => p.tag === tag);
    assert.ok(from?.kind === 'path' && to?.kind === 'path');
    from.points.forEach((point, i) => {
      assert.ok(Math.abs(to.points[i].x - (2 + point.z - 3)) < 1e-10);
      assert.ok(Math.abs(to.points[i].z - (3 - point.x + 2)) < 1e-10);
    });
  }
  const wash = turned.under.find((p) => p.tag === 'portal-wash');
  assert.ok(wash?.kind === 'ellipse');
  assert.ok(Math.abs(wash.rotation + Math.PI / 2) < 1e-10);
});

test('coincident source and target produce finite geometry, including the default facing', () => {
  const checkNumbers = (v: unknown): void => {
    if (typeof v === 'number') assert.ok(Number.isFinite(v));
    else if (v && typeof v === 'object') Object.values(v).forEach(checkNumbers);
  };
  for (const id of ['handgun', 'spectral-claw']) {
    const env = environment(2);
    env.place = () => ({ ...caster });
    env.figure = () => null;
    const fx = effect(id, {}, undefined, env);
    for (const t of [0, 0.1, 0.45, 0.52, 0.9, 1.99]) checkNumbers(fx.sample(t));
  }
});

test('dance settles without an angular snap when a phrase ends during the removal fade', () => {
  const env = environment(5);
  const fx = effect('dance', { in: 0, sway: 0 }, undefined, env);
  const boundary = 8 / 1.8;
  const before = fx.sample(boundary - 1e-6).poses[0].rotation;
  const after = fx.sample(boundary).poses[0].rotation;
  assert.ok(Math.abs(Math.sin(before - after)) < 1e-4, `rotation jumped from ${before} to ${after}`);
  assert.ok(Math.cos(before - after) > 0.99999);
  assert.ok(Math.abs(fx.sample(5 - 1e-6).poses[0].rotation) < 1e-8);
});

test('dance keeps complete turns continuous during a long entrance and settles late joins by a short turn', () => {
  const env = environment(Infinity);
  const fx = effect('dance', { in: 5, sway: 0, spin: 2, tempo: 4 }, undefined, env);
  const before = fx.sample(2 - 1e-6).poses[0].rotation;
  const after = fx.sample(2).poses[0].rotation;
  assert.ok(Math.cos(before - after) > 0.99999, `rotation jumped from ${before} to ${after}`);
  env.life = 3601;
  assert.ok(Math.abs(fx.sample(3600.5).poses[0].rotation) <= Math.PI);
});

test('dance spin values below two disable complete turns without disabling other poses', () => {
  const env = environment(Infinity);
  for (const spin of [0, 1]) {
    const fx = effect('dance', { in: 0, sway: 0, bounce: 0, spin, tempo: 1 }, undefined, env);
    for (const t of [0.25, 0.5, 0.75, 1.25, 2.5]) assert.equal(fx.sample(t).poses[0].rotation, 0);
  }
  assert.ok(Math.abs(effect('dance', { in: 0, sway: 0, spin: 2, tempo: 1 }, undefined, env).sample(1).poses[0].rotation + Math.PI) < 1e-10);
});

test('gate-ring: the gates stand on the ring one after another, stay where they were raised and sink at the end', () => {
  const env = environment(8);
  const place = env.place;
  const fx = effect('gate-ring', { radius: 20, count: 8, rise: 1 }, undefined, env);
  const gates = (t: number) => fx.sample(t).over.filter((p) => p.tag === 'gate');
  assert.ok(gates(0.2).length < 8);
  const up = gates(3);
  assert.equal(up.length, 8);
  for (const g of up) {
    assert.ok(g.kind === 'path');
    const mid = { x: (g.points[0].x + g.points[1].x) / 2 - target.x, z: (g.points[0].z + g.points[1].z) / 2 - target.z };
    assert.ok(Math.abs(Math.hypot(mid.x, mid.z) - 20 * 0.3048) < 1e-6);
  }
  env.place = (p) => { const at = place(p); return at && { x: at.x + 5, z: at.z }; };
  assert.deepEqual(gates(3), up);
  assert.ok(gates(7.8)[0].alpha < up[0].alpha);
  assert.deepEqual(fx.sample(8), empty);
});
