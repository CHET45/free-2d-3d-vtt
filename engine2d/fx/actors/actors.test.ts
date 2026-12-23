import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFx } from '../../../shared/fx/compile.ts';
import type { CompiledBlock } from '../../../shared/fx/compile.ts';
import type { FxBlock, Place } from '../../../shared/fx/types.ts';
import type { BlockEnv2d } from '../blocks/types.ts';
import type { Frame2d, Point2d, Pose2d } from '../code/types.ts';
import { createActorBlock2d } from './index.ts';

const empty: Frame2d = { under: [], over: [], poses: [] };
function compiled(type: string, params = {}, seed = 12): { block: CompiledBlock; seed: number } {
  const timeline = compileFx({ blocks: [{ type, ...params } as FxBlock] }, {
    target: { kind: 'token' }, main: '#6faaff', targets: 1, seed,
  });
  return { block: timeline.blocks[0], seed: timeline.instances[0]?.seed ?? 0 };
}
function environment(life: number, seed: number): BlockEnv2d {
  return {
    life, seed, forward: { x: 1, z: 0 },
    place: (p: Place) => ({ x: (p.base === 'caster' ? 0 : 5) + p.offset[0], z: p.offset[2] }),
    figure: (p: Place) => p.base === 'point' ? null : ({
      id: p.base === 'caster' ? 'caster' : 'target', radius: p.base === 'caster' ? 0.5 : 0.75, facing: Math.PI / 2,
    }),
  };
}
function effect(type: 'strike' | 'react', params = {}, overrides: Partial<BlockEnv2d> = {}, seed = 12) {
  const c = compiled(type, params, seed);
  const env = Object.assign(environment(c.block.life, c.seed), overrides);
  const fx = createActorBlock2d(c.block, env);
  assert.ok(fx);
  return { fx, env, block: c.block };
}
function actor(frame: Frame2d, id = 'caster'): Pose2d {
  const p = frame.poses.find((p) => p.id === id);
  assert.ok(p, `missing ${id} pose`);
  return p;
}
function close(actual: number, expected: number): void { assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`); }
function finite(v: unknown): void {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), `non-finite ${v}`);
  else if (v && typeof v === 'object') Object.values(v).forEach(finite);
}

test('actor factory only handles strike/react and respects off without inventing a fallback', () => {
  for (const type of ['burst', 'dash', 'banner', 'code']) {
    const b = type === 'code' ? compiled(type, { effect: 'dance' }) : compiled(type);
    assert.equal(createActorBlock2d(b.block, environment(b.block.life, b.seed)), null);
  }
  for (const type of ['strike', 'react']) {
    const b = compiled(type);
    b.block.off = true;
    assert.equal(createActorBlock2d(b.block, environment(b.block.life, b.seed)), null);
  }
});

test('strike follows compiler windup/lunge/recoil and stops when the two token bases touch', () => {
  const { fx, block } = effect('strike', { windup: 0.2, lunge: 0.1, recoil: 0.5, reach: 30, back: 1, ease: 'linear', swing: 'none', knock: 0 });
  close(block.hit!, 0.3);
  close(block.life, 0.8);
  close(actor(fx.sample(0.1)).offset.x, -0.2286);
  close(actor(fx.sample(0.2)).offset.x, -0.3048);
  close(actor(fx.sample(0.25)).offset.x, 1.7226);
  close(actor(fx.sample(0.3)).offset.x, 3.75);
  close(actor(fx.sample(0.55)).offset.x, 0.9375);
  assert.ok(actor(fx.sample(0.799999)).offset.x < 1e-8);
  assert.deepEqual(fx.sample(0.8), empty);
});

test('strike reach is SI, never crosses contact even with overshoot easing, and cannot advance through overlapping bases', () => {
  for (const ease of ['linear', 'outBack', 'outElastic']) {
    const { fx } = effect('strike', { windup: 0, lunge: 0.5, recoil: 0.5, reach: 2, ease, swing: 'none', knock: 0 });
    for (const t of [0.1, 0.2, 0.3, 0.4, 0.5]) assert.ok(actor(fx.sample(t)).offset.x <= 0.6096 + 1e-10);
    close(actor(fx.sample(0.5)).offset.x, 0.6096);
  }
  const overlapping = effect('strike', { windup: 0.2, lunge: 0.1, recoil: 0.5, reach: 30, swing: 'none' }, {
    place: (p) => ({ x: p.base === 'caster' ? 0 : 0.8, z: 0 }),
  });
  close(actor(overlapping.fx.sample(0.3)).offset.x, 0);
});

test('strike uses feet with full target offset, follows anchors and permits a point target without a knock pose', () => {
  let at: Point2d = { x: 5, z: 0 };
  const f = effect('strike', { windup: 0, lunge: 0.2, recoil: 0.5, reach: 30, to: { at: 'point.head', offset: [2, 10, 3] } }, {
    place: (p) => p.part === 'feet' ? { x: (p.base === 'caster' ? 0 : at.x) + p.offset[0], z: p.offset[2] } : null,
  });
  const first = actor(f.fx.sample(0.2));
  const distance = Math.hypot(5.6096, 0.9144);
  close(first.offset.x, 5.6096 * (distance - 0.5) / distance);
  close(first.offset.z, 0.9144 * (distance - 0.5) / distance);
  assert.equal(f.fx.sample(0.2).poses.length, 1);
  at = { x: 4, z: 0 };
  assert.notDeepEqual(actor(f.fx.sample(0.2)), first);
});

test('strike coincident anchors normalize cast forward and otherwise use caster facing', () => {
  for (const forward of [{ x: 8, z: 0 }, undefined, { x: 0, z: 0 }]) {
    const f = effect('strike', { windup: 0.2, lunge: 0.1, recoil: 0.5, back: 2, swing: 'none' }, {
      forward, place: () => ({ x: 0, z: 0 }),
    });
    const motion = actor(f.fx.sample(0.1));
    close(motion.offset.x, -0.4572);
    close(motion.offset.z, 0);
    finite(motion);
  }
});

test('strike hit starts knock exactly at impact in the outgoing direction and settles it in 0.25 seconds', () => {
  const { fx } = effect('strike', { windup: 0.2, lunge: 0.1, recoil: 0.6, knock: 2, swing: 'none' });
  assert.equal(fx.sample(0.299999).poses.some((p) => p.id === 'target'), false);
  close(actor(fx.sample(0.3), 'target').offset.x, 0.6096);
  close(actor(fx.sample(0.3), 'target').offset.z, 0);
  assert.ok(actor(fx.sample(0.4), 'target').offset.x < 0.1);
  assert.equal(fx.sample(0.55).poses.some((p) => p.id === 'target'), false);
});

test('strike hop is bounded scale with no map-space sideways or vertical drift', () => {
  const params = { windup: 0, lunge: 0.4, recoil: 0.3, swing: 'none', knock: 0 };
  const normal = actor(effect('strike', params).fx.sample(0.2));
  const hop = actor(effect('strike', { ...params, hop: 10 }).fx.sample(0.2));
  assert.deepEqual(hop.offset, normal.offset);
  assert.ok(hop.scale > 1 && hop.scale <= 1.3);
  assert.equal(hop.rotation, 0);
});

test('strike arc/thrust/slam traces start at impact and end without extending compiler life', () => {
  const shapes: string[] = [];
  for (const swing of ['arc', 'thrust', 'slam']) {
    const { fx } = effect('strike', { windup: 0.2, lunge: 0.1, recoil: 0.5, swing, knock: 0 });
    assert.equal(fx.sample(0.299999).over.length, 0);
    const trace = fx.sample(0.33).over;
    assert.ok(trace.some((p) => p.tag === `strike-${swing}`));
    shapes.push(JSON.stringify(trace));
    assert.equal(fx.sample(0.48).over.length, 0);
  }
  assert.equal(new Set(shapes).size, 3);
  const noTrace = effect('strike', { swing: 'none' });
  assert.equal(noTrace.fx.sample(0.25).over.length, 0);
  const noRecoil = effect('strike', { windup: 0, lunge: 0.1, recoil: 0 });
  assert.equal(noRecoil.env.life, 0.1);
  assert.deepEqual(noRecoil.fx.sample(0.1), empty);
});

test('strike safely suppresses unavailable caster or target anchors without moving hidden tokens', () => {
  for (const absent of ['caster', 'target']) {
    const f = effect('strike');
    const place = f.env.place;
    f.env.place = (p) => p.base === absent ? null : place(p);
    assert.deepEqual(f.fx.sample(0.25), empty);
  }
  const f = effect('strike', {}, { figure: () => null });
  assert.deepEqual(f.fx.sample(0.25), empty);
});

test('react push is away from from, negative push pulls toward it, and both settle by expiry', () => {
  for (const push of [2, -2]) {
    const { fx } = effect('react', { on: 'target', dur: 1, shake: 0, push, flash: 0, ease: 'linear' });
    const peak = actor(fx.sample(0.15), 'target');
    close(peak.offset.x, push * 0.3048);
    close(peak.offset.z, 0);
    close(actor(fx.sample(0.575), 'target').offset.x, push * 0.3048 * 0.5);
    assert.ok(Math.abs(actor(fx.sample(0.999999), 'target').offset.x) < 1e-6);
    assert.deepEqual(fx.sample(1), empty);
  }
});

test('react follows feet and complete on/from offsets; coincident positions use normalized cast forward', () => {
  const f = effect('react', { on: { at: 'target.head', offset: [2, 10, 3] }, from: { at: 'caster', offset: [2, 0, 3] },
    dur: 1, shake: 0, push: 2 }, { place: (p) => p.part === 'feet' ? { x: p.offset[0], z: p.offset[2] } : null,
    forward: { x: 0, z: -6 } });
  close(actor(f.fx.sample(0.15), 'target').offset.x, 0);
  close(actor(f.fx.sample(0.15), 'target').offset.z, -0.6096);
  const glow = f.fx.sample(0.15).over.find((p) => p.tag === 'react-flash');
  assert.ok(glow && glow.kind === 'ellipse');
  close(glow.at.x, 0.6096);
  close(glow.at.z, 0.9144 - 0.6096);
});

test('react seeded shake is seek independent, bounded and different for another instance seed', () => {
  const params = { on: 'target', dur: 1, shake: 1, flash: 0, push: 0 };
  const a = effect('react', params), b = effect('react', params, {}, 13);
  const first = a.fx.sample(0.2);
  assert.notDeepEqual(first, b.fx.sample(0.2));
  a.fx.sample(0.9);
  a.fx.sample(0.1);
  assert.deepEqual(a.fx.sample(0.2), first);
  const offset = actor(first, 'target').offset;
  assert.ok(Math.hypot(offset.x, offset.z) <= Math.SQRT2 * 0.3048 * 0.8);
  assert.deepEqual(effect('react', params, { quality: 'low' }).fx.sample(0.2), first);
});

test('react lift and squash affect bounded scalar scale while spin is radians and never map displacement', () => {
  const params = { on: 'target', dur: 1, shake: 0, push: 0, flash: 0, ease: 'linear' };
  const lift = actor(effect('react', { ...params, lift: 10 }).fx.sample(0.15), 'target');
  assert.ok(lift.scale > 1 && lift.scale <= 1.6);
  assert.deepEqual(lift.offset, { x: 0, z: 0 });
  const compressed = actor(effect('react', { ...params, squash: 0.5 }).fx.sample(0.15), 'target');
  const flattened = actor(effect('react', { ...params, squash: -0.5 }).fx.sample(0.15), 'target');
  close(compressed.scale, 0.75);
  close(flattened.scale, 1.25);
  close(actor(effect('react', { ...params, spin: 1 }).fx.sample(0.5), 'target').rotation, -Math.PI);
});

test('react Canvas rotation preserves the positive 3D yaw direction at a nonzero facing', () => {
  const facing = Math.PI / 4;
  const f = effect('react', { on: 'target', dur: 1, spin: 1, shake: 0, flash: 0, ease: 'linear' }, {
    figure: () => ({ id: 'target', radius: 0.6, facing }),
  });
  const rotation = actor(f.fx.sample(0.25), 'target').rotation;
  const yaw = 2 * Math.PI * 0.25;
  const x = Math.sin(facing) * Math.cos(rotation) - Math.cos(facing) * Math.sin(rotation);
  const z = Math.sin(facing) * Math.sin(rotation) + Math.cos(facing) * Math.cos(rotation);
  close(x, Math.sin(facing + yaw));
  close(z, Math.cos(facing + yaw));
  close(rotation, -yaw);
});

test('react flash paints over the current token position and hide affects body throughout the duration', () => {
  let shift = 0;
  const { fx } = effect('react', { on: 'target', dur: 1, shake: 0, push: 2, flash: 0.8, hide: true, color: '#ff0011' }, {
    place: (p) => ({ x: p.base === 'caster' ? 0 : 5 + shift, z: 0 }),
  });
  for (const t of [0, 0.15, 0.9]) {
    const p = actor(fx.sample(t), 'target');
    assert.equal(p.opacity, 0);
    assert.equal(p.hideChrome, false);
  }
  const f = fx.sample(0.15);
  const glow = f.over.find((p) => p.tag === 'react-flash');
  assert.ok(glow && glow.kind === 'ellipse');
  close(glow.at.x, 5.6096);
  assert.equal(glow.color, '#ff0011');
  close(glow.alpha, 0.8);
  shift = 10;
  const after = fx.sample(0.15).over.find((p) => p.tag === 'react-flash');
  assert.ok(after && after.kind === 'ellipse');
  close(after.at.x, 15.6096);
  assert.deepEqual(fx.sample(1), empty);
});

test('missing react from suppresses only push while available target still hides, flashes and reacts', () => {
  const { fx, env } = effect('react', { on: 'target', dur: 1, shake: 0, push: 5, lift: 2, hide: true }, {
    place: (p) => p.base === 'caster' ? null : { x: 5, z: 0 },
  });
  const f = fx.sample(0.15);
  const p = actor(f, 'target');
  assert.deepEqual(p.offset, { x: 0, z: 0 });
  assert.equal(p.opacity, 0);
  assert.ok(p.scale > 1);
  assert.ok(f.over.length > 0);
  env.place = () => null;
  assert.deepEqual(fx.sample(0.15), empty);
  env.place = () => ({ x: 5, z: 0 });
  env.figure = () => null;
  assert.deepEqual(fx.sample(0.15), empty);
});

test('reduced motion suppresses optional actor movement while retaining strike trace and react hide/flash', () => {
  const strike = effect('strike', { windup: 0.2, lunge: 0.1, recoil: 0.5, hop: 10, knock: 10 }, { reducedMotion: true }).fx;
  assert.equal(strike.sample(0.25).poses.length, 0);
  assert.equal(strike.sample(0.33).poses.length, 0);
  assert.ok(strike.sample(0.33).over.length > 0);
  const react = effect('react', { on: 'target', dur: 1, shake: 1, push: 10, lift: 10, squash: 0.5, spin: 3, hide: true }, { reducedMotion: true }).fx;
  const p = actor(react.sample(0.15), 'target');
  assert.deepEqual(p.offset, { x: 0, z: 0 });
  assert.equal(p.scale, 1);
  assert.equal(p.rotation, 0);
  assert.equal(p.opacity, 0);
  assert.ok(react.sample(0.15).over.length > 0);
});

test('actor sampling is finite, pure, seekable and clipped to the mutable half-open instance lifetime', () => {
  for (const type of ['strike', 'react'] as const) {
    const f = effect(type);
    const before = f.fx.sample(0.25);
    assert.ok(before.poses.length + before.over.length > 0, type);
    f.fx.sample(0.3);
    f.fx.sample(0);
    assert.deepEqual(f.fx.sample(0.25), before);
    for (const t of [0, 0.05, 0.15, 0.25, f.block.life - 1e-6]) finite(f.fx.sample(t));
    for (const t of [-1, NaN, Infinity, f.block.life]) assert.deepEqual(f.fx.sample(t), empty);
    f.env.life = 0.1;
    assert.deepEqual(f.fx.sample(0.1), empty);
    assert.deepEqual(f.fx.sample(0.25), empty);
  }
});
