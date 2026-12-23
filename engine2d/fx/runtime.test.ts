import { createFloors } from '../../engine/floors/core.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CastEvent } from '../../shared/protocol.ts';
import type { App2d, Draw, DrawFrame, Tick } from '../app.ts';
import type { TokenLayer2d, TokenPose2d } from '../tokens/layer.ts';
import { createFx2d, type Fx2dDeps } from './runtime.ts';

/** A page without a screen: draws and frame hooks are kept, the clock is the test's. */
function page(o: { reducedMotion?: boolean; coarse?: boolean; quality?: () => 'low' | 'high'; makers?: Fx2dDeps['makers'] } = {}) {
  const draws: Array<{ layer: string; draw: Draw }> = [];
  const ticks: Tick[] = [];
  let poses: ReadonlyMap<string, TokenPose2d> = new Map();
  const ctx = {
    floors: createFloors({ places: [], image: '' }),
    state: {},
    device: { coarse: o.coarse ?? false, reducedMotion: o.reducedMotion ?? false },
    addDraw(layer: string, draw: Draw) {
      const one = { layer, draw };
      draws.push(one);
      return () => draws.splice(draws.indexOf(one), 1);
    },
    addFrame(tick: Tick) {
      ticks.push(tick);
      return () => {
        const i = ticks.indexOf(tick);
        if (i >= 0) ticks.splice(i, 1);
      };
    },
    markDirty() {},
  } as unknown as App2d;
  const at: Record<string, [number, number]> = { a: [5, 5], b: [9, 5] };
  const tokens = {
    at: (id: string) => {
      if (id === 'boom') throw new Error('a figurine that cannot be placed');
      return at[id] ?? null;
    },
    radius: () => 0.6,
    facing: () => 0,
    setPoses(p: ReadonlyMap<string, TokenPose2d>) {
      poses = p;
    },
  } as unknown as TokenLayer2d;
  let now = 1_000_000;
  const clock = { now: () => now, whenSynced: () => Promise.resolve(), measure: async () => {} } as never;
  const fx = createFx2d({ ctx, tokens, clock, makers: o.makers ?? [], quality: o.quality });
  const ops: string[] = [];
  const g = new Proxy({}, {
    get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : (...args: unknown[]) => void ops.push(`${String(k)}(${args.length})`)),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  const frame = { view: { x: 0, z: 0, scale: 40 }, screen: { w: 800, h: 600 }, dpr: 1, map: { w: 30, h: 30 }, toScreen: (x: number, z: number) => [x * 40, z * 40] } as unknown as DrawFrame;
  return {
    fx,
    ticks,
    pos: at,
    poses: () => poses,
    advance(ms: number) {
      now += ms;
      const t = performance.now;
      const base = t.call(performance);
      performance.now = () => base + ms;
      try {
        for (const tick of ticks.slice()) tick(ms / 1000, 0);
      } finally {
        performance.now = t;
      }
    },
    paint() {
      ops.length = 0;
      for (const d of draws) d.draw(g, frame);
      return ops.slice();
    },
    at: () => now,
  };
}

const cast = (over: Partial<CastEvent>, now: number): CastEvent => ({
  id: 'c1', at: now, dur: 1.2, seed: 7, by: '', name: 'Удар', icon: { glyph: '✦', color: '#c8644a' },
  kind: 'token', area: null,
  caster: { token: 'a', p: [5, 0, 5], ry: 0, h: 1.7, r: 0.6 },
  targets: [{ token: 'b', p: [9, 0, 5], ry: 0, h: 1.7, r: 0.6 }], picked: true,
  point: [9, 0, 5], face: null, move: null, committed: true,
  fx: { blocks: [{ type: 'burst', at: 0 }] } as never,
  ...over,
});

test('coarse pointers default to cheap FX while an explicit quality callback stays live', () => {
  const seen: string[] = [];
  const makers: Fx2dDeps['makers'] = [{ supports: () => true, create(_block, env) {
    return { sample() { seen.push(env.quality); return { under: [], over: [], poses: [] }; } };
  } }];
  const mobile = page({ coarse: true, makers });
  mobile.fx.play(cast({}, mobile.at())); mobile.advance(100);
  assert.equal(seen.at(-1), 'low'); mobile.fx.dispose();
  let quality: 'low' | 'high' = 'high';
  const controlled = page({ coarse: true, makers, quality: () => quality });
  controlled.fx.play(cast({}, controlled.at())); controlled.advance(100);
  assert.equal(seen.at(-1), 'high');
  quality = 'low'; controlled.advance(100);
  assert.equal(seen.at(-1), 'low'); controlled.fx.dispose();
});

test('a block without a 2D version plays the card\'s view: the icon over the caster and the shudder of the target', () => {
  const p = page();
  p.fx.play(cast({}, p.at()));
  assert.equal(p.fx.live(), 1);
  assert.equal(p.ticks.length, 1);
  p.advance(400);
  assert.ok(p.paint().includes('fillText(3)'), 'the glyph is drawn');
  assert.ok(p.poses().has('b'), 'the target shudders');
  p.advance(3000);
  assert.equal(p.fx.live(), 0);
  assert.equal(p.ticks.length, 0, 'no frames once nothing plays');
  assert.equal(p.poses().size, 0, 'no figurine stays displaced');
});

test('a code effect with a 2D twin draws itself and needs no card\'s view', () => {
  const p = page();
  p.fx.play(cast({ committed: false, fx: { blocks: [{ type: 'code', effect: 'contour', dur: 1 }] } as never }, p.at()));
  p.advance(300);
  const ops = p.paint();
  assert.ok(!ops.includes('fillText(3)'), 'no auto-view');
  assert.ok(ops.some((o) => o.startsWith('stroke') || o.startsWith('fill')), 'the twin painted');
});

test('a preview runs on its own clock: held, moved, gone at its end; the server\'s sync leaves it, stand-ins are figures to it', async () => {
  const p = page();
  p.fx.setStandIns([{ id: 'lab', x: 2, z: 2, r: 0.6, ry: 0, color: '#fff' }]);
  const ev = cast({ committed: false, caster: { token: 'lab', p: [2, 0, 2], ry: 0, h: 1.7, r: 0.6 } }, p.at());
  const h = p.fx.playManual(ev);
  h.seek(0.5);
  p.fx.sync([]);
  p.advance(60_000);
  assert.equal(p.fx.live(), 1, 'held at its moment');
  assert.ok(Math.abs(h.time() - 0.5) < 1e-6);
  assert.ok(p.paint().includes('arc(5)'), 'the stand-in is drawn');
  h.resume();
  p.advance(60_000);
  await h.done;
  assert.equal(p.fx.live(), 0);
  const again = p.fx.playManual({ ...ev, id: 'c9' }, { loop: true });
  p.advance(60_000);
  assert.equal(p.fx.live(), 1, 'repeated');
  again.stop();
  await again.done;
  assert.equal(p.fx.live(), 0);
});

test('a late joiner does not see a cast that has ended, and sync ends what the server no longer runs', () => {
  const p = page();
  p.fx.play(cast({ at: p.at() - 60_000 }, p.at()));
  assert.equal(p.fx.live(), 0);
  p.fx.play(cast({ id: 'c2' }, p.at()));
  p.fx.sync([]);
  p.advance(200);
  assert.equal(p.fx.live(), 0);
});

test('a cast the page built itself (a preview, the ?fx= form) outlives the server\'s sync and stop; a held one stays', () => {
  const p = page();
  p.fx.hold(0.3);
  p.fx.playLocal(cast({ id: 'form-a' }, p.at()));
  p.fx.play(cast({ id: 'server-b' }, p.at()));
  p.fx.sync([]);
  p.fx.stopServer();
  p.advance(5000);
  assert.equal(p.fx.live(), 1, 'the local one, held');
  p.fx.hold(null);
  p.advance(5000);
  assert.equal(p.fx.live(), 0, 'it ends on its own once let go');
});

test('a relocating caster is drawn along the track, then left where the table put it', () => {
  const p = page();
  // the server already wrote the landing into the token
  p.pos.a = [9, 5];
  p.fx.play(cast({
    kind: 'point', move: { from: [5, 0, 5], to: [9, 0, 5] }, point: [9, 0, 5], targets: [], picked: false,
    fx: { blocks: [{ type: 'dash', at: 0, dur: 0.5 }] } as never,
  }, p.at()));
  p.advance(250);
  const mid = p.poses().get('a');
  assert.ok(mid && mid.dx < 0 && mid.dx > -4, `drawn on the way: ${mid?.dx}`);
  p.advance(5000);
  assert.equal(p.poses().size, 0);
});

test('a relocating caster that arrives ahead of its zero is held at the start, not at the landing', () => {
  const p = page();
  p.pos.a = [9, 5];
  p.fx.play(cast({
    at: p.at() + 300, kind: 'point', move: { from: [5, 0, 5], to: [9, 0, 5] }, point: [9, 0, 5], targets: [], picked: false,
    fx: { blocks: [{ type: 'dash', at: 0, dur: 0.5 }] } as never,
  }, p.at()));
  for (const ms of [0, 100, 100]) {
    p.advance(ms);
    const pose = p.poses().get('a');
    assert.ok(pose && Math.abs(pose.dx + 4) < 1e-6, `held at the start before the zero: ${pose?.dx}`);
  }
  p.advance(350);
  const mid = p.poses().get('a');
  assert.ok(mid && mid.dx < 0 && mid.dx > -4, `then on its way: ${mid?.dx}`);
});

test('reduced motion: the auto-view does not shake the figurines it reached', () => {
  const p = page({ reducedMotion: true });
  p.fx.play(cast({ fx: { blocks: [{ type: 'flash', at: 0 }] } as never }, p.at()));
  p.advance(500);
  assert.equal(p.poses().size, 0);
});

test('an effect whose frame throws is dropped alone, and a file that does not compile plays nothing', () => {
  const p = page();
  p.fx.play(cast({ id: 'ok' }, p.at()));
  p.fx.play(cast({
    id: 'bad', caster: { token: 'boom', p: [1, 0, 1], ry: 0, h: 1.7, r: 0.6 }, kind: 'point', targets: [], picked: false,
    move: { from: [1, 0, 1], to: [3, 0, 1] }, fx: { blocks: [{ type: 'dash', at: 0, dur: 0.5 }] } as never,
  }, p.at()));
  const warn = console.warn;
  console.warn = () => {};
  try {
    p.advance(100);
    p.fx.play(cast({ id: 'nofx', point: null as never }, p.at()));
  } finally {
    console.warn = warn;
  }
  assert.ok(p.fx.recent().some((h) => h.id === 'ok'));
  assert.ok(!p.fx.recent().some((h) => h.id === 'nofx'));
  assert.equal(p.fx.live(), 1, 'the good cast plays on, the broken one is gone');
  assert.ok(p.paint().length > 0, 'and is drawn');
});
