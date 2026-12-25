import { createFloors } from '../../engine/floors/core.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { App2d, Draw, DrawFrame, Tick } from '../app.ts';
import type { TokenLayer2d } from '../tokens/layer.ts';
import { createLasting2d, lastingOf2d, REST_HZ, type LastingEffect2d } from './lasting.ts';

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const d of disposers.splice(0)) d();
});

/** A page without a screen: 800×600 at 40 px a metre from the origin; the clock is the test's. */
function page(o: { reducedMotion?: boolean; coarse?: boolean; quality?: () => 'low' | 'high' } = {}) {
  const draws: Array<{ layer: string; draw: Draw }> = [];
  const ticks: Tick[] = [];
  const onDraws: Array<() => void> = [];
  let dirty = 0;
  const view = { x: 10, z: 7.5, scale: 40 };
  const ctx = {
    floors: createFloors({ places: [], image: '' }),
    device: { coarse: o.coarse ?? false, reducedMotion: o.reducedMotion ?? false },
    addDraw(layer: string, draw: Draw) {
      draws.push({ layer, draw });
      return () => {};
    },
    addFrame(tick: Tick) {
      ticks.push(tick);
      return () => {
        const i = ticks.indexOf(tick);
        if (i >= 0) ticks.splice(i, 1);
      };
    },
    markDirty() {
      dirty++;
    },
    view: () => view,
    screen: () => ({ w: 800, h: 600 }),
    toScreen: (x: number, z: number): [number, number] => [x * 40, z * 40],
  } as unknown as App2d;
  const at: Record<string, [number, number]> = { a: [5, 5], far: [500, 500] };
  const tokens = {
    at: (id: string) => at[id] ?? null,
    radius: () => 0.6,
    facing: () => 0,
    setPoses() {},
    onDraw: (fn: () => void) => (onDraws.push(fn), () => {}),
  } as unknown as TokenLayer2d;
  let now = 1_000_000;
  const layer = createLasting2d({ ctx, tokens, clock: { now: () => now }, quality: o.quality });
  disposers.push(() => layer.dispose());
  const ops: string[] = [];
  const g = new Proxy({}, {
    get: (_t, k) => (...args: unknown[]) => void ops.push(`${String(k)}(${args.length})`),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  const frame = { view: { x: 10, z: 7.5, scale: 40 }, screen: { w: 800, h: 600 }, dpr: 1, map: { w: 30, h: 30 }, toScreen: (x: number, z: number) => [x * 40, z * 40] } as unknown as DrawFrame;
  return {
    layer,
    ticks,
    pos: at,
    view,
    at: () => now,
    dirty: () => dirty,
    advance(ms: number) {
      now += ms;
      for (const t of ticks.slice()) t(ms / 1000, 0);
    },
    drawn() {
      for (const fn of onDraws) fn();
    },
    paint() {
      ops.length = 0;
      for (const d of draws) d.draw(g, frame);
      return ops.slice();
    },
  };
}

const effect = (id: string, token: string, t0: number, block: Record<string, unknown> = {}): LastingEffect2d => ({
  id, token, t0, seed: 3, color: '#4aa3ff',
  block: { type: 'code', effect: 'contour', dur: 6, params: { width: 0.45 }, ...block } as never,
});

test('lasting views use cheap coarse-pointer detail and the same explicit quality override', () => {
  const low = page({ coarse: true });
  const high = page({ coarse: true, quality: () => 'high' });
  for (const p of [low, high]) p.layer.set([effect('e1', 'a', p.at() - 2000)]);
  const strokes = (ops: string[]) => ops.filter(v => v.startsWith('stroke')).length;
  assert.ok(strokes(low.paint()) < strokes(high.paint()), 'low detail omits all extra halo strokes');
});

test('the effects of the figurines, one per lasting block, with the figurine named', () => {
  const list = lastingOf2d([{ id: 't1', effects: [{ id: 'e1', block: { type: 'code' } as never, color: '#fff', t0: 5, seed: 1 }] }, { id: 't2' }]);
  assert.deepEqual(list.map((e) => [e.id, e.token]), [['e1', 't1']]);
});

test('a mindset left on a figurine draws its contour round the disc, and rests without a frame loop', () => {
  const p = page();
  p.layer.set([effect('e1', 'a', p.at() - 120_000)]);
  assert.equal(p.layer.active(), 1);
  assert.ok(p.paint().some((o) => o.startsWith('arc') || o.startsWith('ellipse') || o.startsWith('stroke')), 'painted');
  assert.equal(p.ticks.length, 0, 'long past its rise: no frame hook');
});

test('an effect fades over its out once the server no longer lists it, then goes', () => {
  const p = page();
  p.layer.set([effect('e1', 'a', p.at() - 120_000)]);
  p.layer.set([]);
  assert.equal(p.ticks.length, 1, 'frames while it fades');
  p.advance(300);
  assert.equal(p.layer.active(), 1);
  p.advance(1000);
  p.advance(16);
  assert.equal(p.layer.active(), 0);
  assert.equal(p.ticks.length, 0);
});

test('a figurine out of the view draws nothing of its effect; one with no 2D twin shows nothing and breaks nothing', () => {
  const p = page();
  p.layer.set([effect('e1', 'far', p.at() - 1000), effect('e2', 'a', p.at() - 1000, { effect: 'no-such' })]);
  assert.equal(p.layer.active(), 0);
  assert.deepEqual(p.paint(), []);
  // the figurine comes into view: its effect is drawn on the next drawing of the figurines
  p.pos.far = [6, 6];
  p.drawn();
  assert.equal(p.layer.active(), 1);
});

test('the map drawn along under resting effects marks nothing; a figurine that moved does', () => {
  const p = page({ reducedMotion: true });
  p.layer.set([effect('e1', 'a', p.at() - 120_000)]);
  p.drawn();
  const before = p.dirty();
  for (let i = 0; i < 5; i++) {
    p.view.x += 0.1;
    p.drawn();
  }
  assert.equal(p.dirty(), before);
  p.pos.a = [6, 5];
  p.drawn();
  assert.ok(p.dirty() > before);
});

test(`at rest it moves at ${REST_HZ} a second on a timer; with «reduce motion» it is still`, async () => {
  const p = page();
  p.layer.set([effect('e1', 'a', p.at() - 120_000)]);
  const before = p.dirty();
  await new Promise((r) => setTimeout(r, 1000 / REST_HZ * 2.5));
  assert.ok(p.dirty() - before >= 2, `the timer marked it: ${p.dirty() - before}`);
  const q = page({ reducedMotion: true });
  q.layer.set([effect('e1', 'a', q.at() - 120_000)]);
  const still = q.dirty();
  await new Promise((r) => setTimeout(r, 1000 / REST_HZ * 2.5));
  assert.equal(q.dirty(), still);
});
