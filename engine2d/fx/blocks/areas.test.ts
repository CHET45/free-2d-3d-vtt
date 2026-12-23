import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TargetSpec } from '../../../shared/ability.ts';
import { compileFx } from '../../../shared/fx/compile.ts';
import { inArea, resolveArea } from '../../../shared/fx/geometry.ts';
import type { FxBlock, Resolved } from '../../../shared/fx/types.ts';
import { FT } from '../../../shared/units.ts';
import type { Paint2d } from '../code/types.ts';
import { area, dome } from './areas.ts';
import type { BlockEnv2d } from './types.ts';

const empty = { under: [], over: [], poses: [] };
function fixture<T extends 'area' | 'dome'>(type: T, params = {}, target: TargetSpec = { kind: 'point' }, seed = 12) {
  const tl = compileFx({ blocks: [{ type, ...params } as FxBlock] }, { target, main: '#6faaff', targets: 1, seed });
  const b = tl.blocks[0];
  const env: BlockEnv2d = { life: b.life, seed: tl.instances[0].seed, place: () => ({ x: 7, z: 8 }), quality: 'high' };
  return { p: b.p as Resolved<T>, env };
}
const paints = (frame: ReturnType<ReturnType<typeof area>['sample']>) => [...frame.under, ...frame.over];
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

for (const spec of [
  { shape: 'circle', radius: 10 },
  { shape: 'cone', length: 20, angle: 90 },
  { shape: 'line', length: 20, width: 5 },
  { shape: 'rect', length: 20, width: 10 },
] as const) {
  test(`area aim uses the shared ${spec.shape} geometry rather than on/radius`, () => {
    const target: TargetSpec = { kind: 'direction', area: spec };
    const { p, env } = fixture('area', { in: 0, out: 0, radius: 1 }, target);
    const resolved = resolveArea(target, [2, 4, 3], [8, 4, 11], 0);
    assert.ok(resolved);
    env.area = resolved;
    env.place = () => null; // aim ignores on, including an anchor unavailable on this page
    const frame = area(env, p).sample(0.5);
    const edge = frame.under.find((v) => v.tag === 'area-edge');
    assert.ok(edge);
    if (spec.shape === 'circle') {
      assert.equal(edge.kind, 'arc');
      if (edge.kind !== 'arc') return;
      assert.deepEqual(edge.at, { x: 8, z: 11 });
      close(edge.radius, 3.048);
    } else {
      assert.equal(edge.kind, 'path');
      if (edge.kind !== 'path') return;
      for (const q of edge.points) assert.ok(inArea(resolved, [q.x, 4, q.z], 1e-8));
      const xs = edge.points.map((q) => (q.x - 2) * 0.6 + (q.z - 3) * 0.8);
      if (spec.shape === 'cone' || spec.shape === 'line') close(Math.min(...xs), 0);
      if (spec.shape === 'line') close(Math.max(...xs), 6.096);
      if (spec.shape === 'rect') { close(Math.min(...xs), 10 - 3.048); close(Math.max(...xs), 10 + 3.048); }
      if (spec.shape === 'cone') close(Math.max(...edge.points.map((q) => Math.hypot(q.x - 2, q.z - 3))), 6.096);
    }
  });
}

test('area ring uses the compiled width, scales the band with grow, and never fills its hole', () => {
  const { p, env } = fixture('area', { shape: 'ring', radius: 10, width: 2, in: 1, out: 0, pattern: 'grid' });
  const fx = area(env, p);
  const band = fx.sample(1).under.find((v) => v.tag === 'area-fill');
  const growing = fx.sample(0.5).under.find((v) => v.tag === 'area-fill');
  assert.ok(band?.kind === 'arc' && growing?.kind === 'arc');
  close(band.width, 0.6096);
  close(band.radius + band.width / 2, 3.048);
  close(growing.radius / band.radius, 0.75);
  close(growing.width / band.width, 0.75);
  for (const p of paints(fx.sample(1))) {
    if (p.tag !== 'area-pattern' || p.kind !== 'path') continue;
    for (const q of p.points) assert.ok(Math.hypot(q.x - 7, q.z - 8) >= 2.4384 + p.width / 2 - 1e-8);
  }
});

for (const type of ['area', 'dome'] as const) {
  test(`${type} follows available anchors, clips invalid time and mutable life, and seeks deterministically`, () => {
    const { p, env } = fixture(type, { in: 0, out: 0, pattern: 'cracks' });
    const fx = type === 'area' ? area(env, p as Resolved<'area'>) : dome(env, p as Resolved<'dome'>);
    const first = fx.sample(0.5);
    assert.ok(paints(first).length > 0);
    fx.sample(1); fx.sample(0.2);
    assert.deepEqual(fx.sample(0.5), first);
    for (const t of [-1, env.life, Infinity, NaN]) assert.deepEqual(fx.sample(t), empty);
    env.place = () => ({ x: 17, z: 8 });
    assert.notDeepEqual(fx.sample(0.5), first);
    env.place = () => null;
    assert.deepEqual(fx.sample(0.5), empty);
    env.life = 0.4;
    assert.deepEqual(fx.sample(0.5), empty);
  });
}

for (const spec of [
  { shape: 'circle', radius: 10 }, { shape: 'cone', length: 20, angle: 30 },
  { shape: 'line', length: 20, width: 5 }, { shape: 'rect', length: 20, width: 10 },
] as const) {
  test(`${spec.shape} pattern strokes stay inside the aimed footprint when rotated`, () => {
    const target: TargetSpec = { kind: 'direction', area: spec };
    const { p, env } = fixture('area', { in: 0, out: 0, spin: 0.4, pattern: 'grid' }, target);
    const resolved = resolveArea(target, [2, 4, 3], [8, 4, 11], 0);
    assert.ok(resolved); env.area = resolved;
    const lines = paints(area(env, p).sample(0.63)).filter((v) => v.tag === 'area-pattern');
    assert.ok(lines.length > 0);
    for (const line of lines) {
      assert.equal(line.kind, 'path'); if (line.kind !== 'path') continue;
      for (let i = 1; i < line.points.length; i++) {
        for (const f of [0, 0.5, 1]) for (const a of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
          const x: number = line.points[i - 1].x * (1 - f) + line.points[i].x * f + Math.cos(a) * line.width / 2;
          const z: number = line.points[i - 1].z * (1 - f) + line.points[i].z * f + Math.sin(a) * line.width / 2;
          assert.ok(inArea(resolved, [x, 4, z], 1e-8), `${spec.shape} pattern escaped`);
        }
      }
    }
  });
}

test('patterns use the instance seed, remain distinct, and quality can drop decorative paths', () => {
  const first = fixture('area', { in: 0, out: 0, pattern: 'cracks' });
  const other = fixture('area', { in: 0, out: 0, pattern: 'cracks' }, undefined, 44);
  assert.notDeepEqual(area(first.env, first.p).sample(0.5), area(other.env, other.p).sample(0.5));
  const signatures = new Set<string>();
  for (const pattern of ['sigil', 'cracks', 'ripples', 'grid', 'runes', 'flames', 'pool']) {
    const { p, env } = fixture('area', { in: 0, out: 0, pattern });
    const lines = paints(area(env, p).sample(0.5)).filter((v) => v.tag === 'area-pattern');
    assert.ok(lines.length > 0, pattern); signatures.add(JSON.stringify(lines));
    env.quality = 'low';
    assert.equal(paints(area(env, p).sample(0.5)).filter((v) => v.tag === 'area-pattern').length, 0);
  }
  assert.equal(signatures.size, 7);
});

test('area draw, fade, shrink, burn, pulse and reduced motion affect their intended channels', () => {
  const make = (params = {}, reducedMotion = false) => {
    const { p, env } = fixture('area', { shape: 'circle', radius: 10, pattern: 'sigil', in: 1, out: 1, dur: 4, ...params });
    env.reducedMotion = reducedMotion; return area(env, p);
  };
  const maxRadius = (v: Paint2d[]) => Math.max(...v.filter((p) => p.kind === 'arc').map((p) => p.kind === 'arc' ? p.radius : 0));
  const edge = (v: Paint2d[]) => v.find((p) => p.tag === 'area-edge');
  const drawn = edge(paints(make({ appear: 'draw' }).sample(0.5)));
  assert.ok(drawn?.kind === 'arc'); close(drawn.end - drawn.start, Math.PI * 1.5);
  const faded = edge(paints(make({ appear: 'fade', pulse: 0 }).sample(0.5)));
  assert.ok(faded); close(faded.alpha, 0.5);
  assert.ok(maxRadius(paints(make({ vanish: 'shrink' }).sample(3.5))) < 10 * FT);
  assert.ok(maxRadius(paints(make({ vanish: 'burn' }).sample(3.5))) < 10 * FT);
  const still = make({ pulse: 2, spin: 1 }, true);
  assert.deepEqual(still.sample(1.2), still.sample(1.4));
  assert.notDeepEqual(make({ pulse: 2, spin: 1 }).sample(1.2), make({ pulse: 2, spin: 1 }).sample(1.4));
});

test('dome colours the ground by its opacity and leaves the figurines under a thin film, without changing figure poses or camera visibility', () => {
  const { p, env } = fixture('dome', { radius: 15, in: 0, out: 0, opacity: 1, full: true, closed: true, dim: 1 });
  const frame = dome(env, p).sample(1);
  for (const [layer, alpha] of [[frame.under, 0.6], [frame.over, 0.15]] as const) {
    const shell = layer.find((v) => v.tag === 'dome-fill');
    assert.ok(shell?.kind === 'ellipse');
    close(shell.rx, 4.572); close(shell.rz, 4.572); close(shell.alpha, alpha);
  }
  assert.deepEqual(frame.poses, []);
  assert.deepEqual(dome(env, { ...p, full: false, closed: false, dim: 0 }).sample(1), frame);
});

test('dome reveal modes and seeded shattering have seekable bounded lifetimes', () => {
  const frames = new Set<string>();
  for (const appear of ['grow', 'fade', 'drop', 'weave']) {
    const { p, env } = fixture('dome', { appear, in: 1, dur: 4, out: 1 });
    const frame = dome(env, p).sample(0.5); assert.ok(paints(frame).length > 0); frames.add(JSON.stringify(frame));
  }
  assert.equal(frames.size, 4);
  const { p, env } = fixture('dome', { vanish: 'shatter', dur: 4, out: 1 });
  const fx = dome(env, p); const broken = fx.sample(3.5);
  assert.ok(paints(broken).some((v) => v.tag === 'dome-shard'));
  fx.sample(3.9); assert.deepEqual(fx.sample(3.5), broken); assert.deepEqual(fx.sample(4), empty);
  env.reducedMotion = true;
  assert.equal(paints(dome(env, p).sample(3.5)).filter((v) => v.tag === 'dome-shard').length, 0);
});

test('drawn area and woven dome reveal their pattern with the surface instead of flashing it at time zero', () => {
  const a = fixture('area', { appear: 'draw', in: 1, out: 0, pattern: 'sigil' });
  assert.deepEqual(area(a.env, a.p).sample(0), empty);
  const d = fixture('dome', { appear: 'weave', in: 1, out: 0, pattern: 'hex' });
  assert.deepEqual(dome(d.env, d.p).sample(0), empty);
});

test('burn removes a ring from both edges while shrink scales the hole with its band', () => {
  const burned = fixture('area', { shape: 'ring', radius: 10, width: 4, appear: 'fade', vanish: 'burn', dur: 4, in: 0, out: 1 });
  const shrunk = fixture('area', { shape: 'ring', radius: 10, width: 4, appear: 'fade', vanish: 'shrink', dur: 4, in: 0, out: 1 });
  const burn = area(burned.env, burned.p).sample(3.1).under.find((v) => v.tag === 'area-fill');
  const shrink = area(shrunk.env, shrunk.p).sample(3.1).under.find((v) => v.tag === 'area-fill');
  assert.ok(burn?.kind === 'arc' && shrink?.kind === 'arc');
  assert.ok(burn.radius - burn.width / 2 > 6 * FT);
  assert.ok(shrink.radius - shrink.width / 2 < 6 * FT);
});

test('a transparent dome has no surviving rim, pattern or shatter fragments', () => {
  const { p, env } = fixture('dome', { opacity: 0, pattern: 'hex', vanish: 'shatter', dur: 4, in: 0, out: 1 });
  const fx = dome(env, p);
  assert.equal(paints(fx.sample(1)).length, 0);
  assert.equal(paints(fx.sample(3.5)).length, 0);
});
