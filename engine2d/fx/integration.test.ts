import { createFloors } from '../../engine/floors/core.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { App2d, Draw, DrawFrame, Tick } from '../app.ts';
import type { TokenLayer2d, TokenPose2d } from '../tokens/layer.ts';
import type { CastEvent } from '../../shared/protocol.ts';
import type { ScreenFrame2d } from './screen/types.ts';
import { createFx2d } from './runtime.ts';
import { createLasting2d } from './lasting.ts';
import { combinePoses2d, restPose2d } from './poses.ts';
import { DEFAULT_MAKERS_2D } from './makers.ts';
import type { BlockMaker2d } from './runtime.ts';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const off of cleanups.splice(0).reverse()) off(); });

function page(makers?: readonly BlockMaker2d[]) {
  let time = 10_000;
  const originalNow = performance.now;
  performance.now = () => time;
  cleanups.push(() => { performance.now = originalNow; });
  const ticks = new Set<Tick>();
  const draws = new Map<string, Draw[]>();
  const channels = new Map<string, ReadonlyMap<string, TokenPose2d>>();
  let screen: ScreenFrame2d | undefined;
  const ctx = {
    floors: createFloors({ places: [], image: '' }),
    device: { reducedMotion: false }, state: {},
    screen: () => ({ w: 800, h: 600 }), view: () => ({ scale: 40 }),
    toScreen: (x: number, z: number) => [x * 40, z * 40],
    addFrame: (fn: Tick) => (ticks.add(fn), () => { ticks.delete(fn); }),
    addDraw: (layer: string, draw: Draw) => { draws.set(layer, [...(draws.get(layer) ?? []), draw]); return () => {}; },
    markDirty() {},
  } as unknown as App2d;
  const positions: Record<string, [number, number]> = { a: [5, 5], b: [9, 5] };
  const combined = (id: string, except?: string): TokenPose2d => {
    return combinePoses2d(channels, except).get(id) ?? restPose2d();
  };
  const tokens = {
    at: (id: string) => positions[id] ?? null,
    radius: () => 0.6, facing: () => 0,
    setPoses: (p: ReadonlyMap<string, TokenPose2d>, channel = 'cast') => { channels.set(channel, p); },
    visual(id: string, except?: string) {
      const base = positions[id]; if (!base) return null;
      const pose = combined(id, except);
      return { x: base[0] + pose.dx, z: base[1] + pose.dz, radius: 0.6 * pose.scale, facing: pose.turn, alpha: pose.alpha };
    },
    onDraw: () => () => {},
  } as unknown as TokenLayer2d;
  const clock = { now: () => time } as never;
  const fx = createFx2d({ ctx, tokens, clock, makers, screen: { render: (f: ScreenFrame2d) => { screen = f; }, dispose() {} } });
  cleanups.push(() => fx.dispose());
  return {
    ctx, tokens, clock, fx, positions, channels, combined, draws,
    screen: () => screen,
    step(t: number) { time = 10_000 + t * 1000; for (const tick of [...ticks]) tick(1 / 60, time); },
    cast(blocks: unknown[], extra: Partial<CastEvent> = {}) {
      fx.play({ id: 'cast', at: 10_000, dur: 3, seed: 3, by: '', name: 'Probe', icon: { glyph: 'x', color: '#ffffff' },
        kind: 'token', area: null, caster: { token: 'a', p: [5, 0, 5], ry: 0, h: 1.7, r: 0.6 },
        targets: [{ token: 'b', p: [9, 0, 5], ry: 0, h: 1.7, r: 0.6 }], picked: true,
        point: [9, 0, 5], face: null, move: null, committed: true, fx: { blocks } as never, ...extra });
    },
  };
}

test('default runtime draws world and actor blocks without the auto card', () => {
  const p = page();
  p.cast([{ type: 'burst' }, { type: 'react', on: 'caster', dur: 1, spin: 1, shake: 0 }]);
  p.step(0.25);
  assert.equal(p.fx.recent()[0].auto, false);
  assert.ok(p.combined('a').turn > 0, 'positive spin preserves the 3D shared-facing direction through the Canvas pose conversion');
});

test('following text anchors use this frame actor displacement', () => {
  const p = page();
  p.cast([{ type: 'react', on: 'target', from: 'caster', dur: 1, push: 3, shake: 0, flash: 0 },
    { type: 'text', on: 'target', text: 'Follow', dur: 1, rise: 0 }]);
  p.step(0.15);
  const pose = p.combined('b');
  assert.ok(pose.dx > 0);
  const text = p.screen()?.labels.find((v) => v.text === 'Follow');
  assert.ok(text, 'the screen factory is connected');
  assert.ok(Math.abs(text.x - (9 + pose.dx) * 40) < 1e-6);
});

test('code contour paint follows the composed actor body on the same frame', () => {
  const p = page();
  p.cast([{ type: 'react', on: 'caster', from: 'target', dur: 1, push: 3, shake: 0, flash: 0 },
    { type: 'code', effect: 'contour', dur: 1, params: { on: 'caster', in: 0 } }]);
  p.step(0.15);
  const centres: number[] = [];
  const g = new Proxy({ globalAlpha: 1 }, { get(target, key) {
    if (key === 'globalAlpha') return target.globalAlpha;
    if (key === 'arc') return (x: number) => { centres.push(x); };
    return () => {};
  }, set(target, key, value) { if (key === 'globalAlpha') target.globalAlpha = value; return true; } }) as unknown as CanvasRenderingContext2D;
  const f = { toScreen: p.ctx.toScreen, view: p.ctx.view(), screen: p.ctx.screen(), dpr: 1 } as DrawFrame;
  for (const draw of p.draws.get('over') ?? []) draw(g, f);
  assert.ok(centres.length > 0);
  assert.ok(centres.every((x) => Math.abs(x - (5 + p.combined('a').dx)) < 1e-6));
});

test('projectile launch anchors capture the actor pose at launch and stay fixed when the body moves', () => {
  let launch: { x: number; z: number } | null = null;
  const recorder: BlockMaker2d = {
    supports: (t) => t === 'projectile',
    create(block, env) { return { sample() { launch = env.place((block.p as never as { from: never }).from); return { under: [], over: [], poses: [] }; } }; },
  };
  const p = page([recorder, ...DEFAULT_MAKERS_2D]);
  p.cast([{ type: 'react', on: 'caster', from: 'target', dur: 1, push: 3, shake: 0 },
    { type: 'projectile', at: 0.25, dur: 1 }]);
  p.step(0.25);
  const atLaunch = launch as { x: number; z: number } | null;
  assert.ok(atLaunch);
  assert.ok(Math.abs(atLaunch.x - (5 + p.combined('a').dx)) < 1e-6, 'launch at the displayed actor');
  p.positions.a = [10, 5];
  p.step(0.5);
  assert.deepEqual(launch, atLaunch, 'movement does not drag the launch origin');
});

test('stop fades pose offsets, rotation, scale, hidden opacity and screen dim to identity', () => {
  const p = page();
  p.cast([{ type: 'react', on: 'target', dur: 2, push: 3, spin: 1, squash: 0.4, hide: true, shake: 0 },
    { type: 'grade', dim: 0.8, dur: 2, in: 0, out: 0 }]);
  p.step(0.3);
  const before = p.combined('b');
  p.fx.stop('cast', 1000);
  p.step(0.8);
  const middle = p.combined('b');
  assert.ok(Math.abs(middle.dx - before.dx / 2) < 1e-6);
  assert.ok(Math.abs(middle.turn - before.turn / 2) < 1e-6);
  assert.ok(Math.abs(middle.scale - (1 + (before.scale - 1) / 2)) < 1e-6);
  assert.equal(middle.alpha, 0.5);
  assert.ok(Math.abs((p.screen()?.dim ?? -1) - 0.4) < 1e-6);
  p.step(1.4);
  assert.equal(p.channels.get('cast')?.size, 0);
  assert.equal(p.screen()?.dim, 0);
});

test('committed lasting dance composes with the transient channel and fades to rest on removal', () => {
  const p = page();
  const lasting = createLasting2d({ ctx: p.ctx, tokens: p.tokens, clock: p.clock });
  cleanups.push(() => lasting.dispose());
  p.tokens.setPoses(new Map([['a', { dx: 1, dz: 0, turn: 0, scale: 1, alpha: 1, chrome: true }]]));
  lasting.set([{ id: 'song', token: 'a', t0: 9800, seed: 3, color: '#ffffff',
    block: { type: 'code', effect: 'dance', dur: 3, params: { tempo: 2, bounce: 0.6, sway: 12, sparks: 0 } } as never }]);
  assert.ok(p.channels.get('lasting')?.get('a')?.scale! > 1, 'server-held dance poses reach the token compositor');
  assert.equal(p.combined('a').dx, 1, 'cast pose survives lasting update');
  lasting.set([]);
  p.step(1);
  assert.equal(p.channels.get('lasting')?.size, 0);
});

// The starter set, and the campaign's own ability files where there is a campaign.
test('every ability has concrete renderers without auto fallback', () => {
  const files = ['../../fixtures/campaign/abilities/', '../../campaign/abilities/'].map((d) => new URL(d, import.meta.url))
    .flatMap((d) => (existsSync(d) ? readdirSync(d).filter((n) => n.endsWith('.json')).map((n) => new URL(n, d)) : []));
  assert.ok(files.length >= 17);
  for (const file of files) {
    const a = JSON.parse(readFileSync(file, 'utf8'));
    const id = a.id;
    const p = page();
    p.cast(a.fx.blocks, { id, kind: a.target.kind, area: a.target.area ?? null, icon: a.icon, fx: a.fx });
    assert.equal(p.fx.recent()[0]?.auto, false, id);
    for (const t of [0.05, 0.2, 0.5, 1, 2]) p.step(t);
    p.fx.dispose();
  }
});
