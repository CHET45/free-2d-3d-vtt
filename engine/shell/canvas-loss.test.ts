// The canvases a browser takes away: hidden from the first loss to the last return, what is kept aside made anew
// (canvas-loss.ts, and those who ask `canvasTurn`).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMapSight } from '../fog/view.ts';
import { createDiscs } from '../../engine2d/tokens/discs.ts';
import { aside, canvasTurn, forgetAside, forgetStuck, isWhole, noCanvas, onAsideLost, onStarved, RETRY_MAX_MS, RETRY_MS, RETRY_SOON_MS, starved, watchCanvasLoss, worthReload } from './canvas-loss.ts';

function page(n: number) {
  const canvases = Array.from({ length: n }, () => new EventTarget());
  const log: string[] = [];
  let timer: (() => void) | null = null;
  let seen = true;
  let words = false;
  const quiet = new Set<EventTarget>();
  let looked = (): void => {};
  const watch = watchCanvasLoss(canvases, {
    lost: () => log.push('lost'), back: () => log.push(`back ${canvasTurn()}`), stuck: () => {
      log.push('stuck');
      return words ? () => void log.push('taken back') : undefined;
    },
    shown: () => log.push('shown'), gone: (c) => quiet.has(c),
    after: (fn) => { timer = fn; return () => { timer = null; }; }, visible: () => seen,
    looked: (fn) => { looked = fn; return () => {}; },
  });
  return {
    log, says: () => { words = true; }, stop: watch.stop, drawn: watch.drawn, silent: (i: number, on = true) => { if (on) quiet.add(canvases[i]); else quiet.delete(canvases[i]); }, look: (on: boolean) => { seen = on; if (on) looked(); }, timer: () => timer, late: () => { const fn = timer; timer = null; fn?.(); },
    tell: (i: number, type: 'contextlost' | 'contextrestored') => canvases[i].dispatchEvent(new Event(type)),
  };
}
/** One whole loss, of a page of one canvas. */
function lose(): void {
  const p = page(1);
  p.tell(0, 'contextlost');
  p.tell(0, 'contextrestored');
  p.stop();
}

test('the picture is hidden from the first canvas gone until the last one is back, then drawn once', () => {
  const p = page(3), t0 = canvasTurn();
  for (const i of [0, 1, 2]) p.tell(i, 'contextlost');
  p.tell(0, 'contextrestored');
  p.tell(1, 'contextrestored');
  assert.deepEqual(p.log, ['lost'], 'a map back before its fog is not shown');
  p.tell(2, 'contextrestored');
  assert.deepEqual(p.log, ['lost', `back ${t0 + 1}`]);
  p.late();
  assert.equal(p.log.length, 2);
  p.tell(0, 'contextlost');
  p.tell(0, 'contextrestored');
  assert.deepEqual(p.log.slice(2), ['lost', `back ${t0 + 2}`], 'and the next time too');
});

test('a picture that is back is seen only drawn: two frames with every canvas in place', () => {
  const p = page(2), t = canvasTurn();
  assert.equal(p.drawn(), false, 'an ordinary frame asks for nothing');
  for (const i of [0, 1]) p.tell(i, 'contextlost');
  assert.equal(p.drawn(), false);
  for (const i of [0, 1]) p.tell(i, 'contextrestored');
  assert.deepEqual(p.log, ['lost', `back ${t + 1}`], 'back and empty: not seen yet');
  assert.equal(p.drawn(), true);
  assert.equal(p.log.length, 2);
  assert.equal(p.drawn(), false);
  assert.equal(p.log.at(-1), 'shown');
  p.stop();
});

test('a map back before its fog is even said to be gone is not seen: the frame finds the fog gone by itself', () => {
  const p = page(2);
  p.tell(0, 'contextlost');
  p.tell(0, 'contextrestored');
  p.silent(1);
  p.drawn();
  p.drawn();
  assert.ok(!p.log.includes('shown'));
  assert.equal(p.log.at(-1), 'lost');
  // its events come after all
  p.tell(1, 'contextlost');
  p.silent(1, false);
  p.tell(1, 'contextrestored');
  p.drawn();
  p.drawn();
  assert.equal(p.log.at(-1), 'shown');
  assert.equal(p.log.filter((x) => x === 'lost').length, 2);
  p.stop();
});

test('canvases that do not come back load the page again, once somebody looks at it', () => {
  const p = page(2);
  p.tell(0, 'contextlost');
  p.look(false);
  p.late();
  assert.deepEqual(p.log, ['lost']);
  p.look(true);
  p.late();
  assert.deepEqual(p.log, ['lost', 'stuck']);
});

test('a page that only says the canvases do not come back takes the words off when they do, and never says it twice', () => {
  const p = page(2);
  p.says();
  for (const i of [0, 1]) p.tell(i, 'contextlost');
  p.late();
  assert.deepEqual(p.log, ['lost', 'stuck']);
  p.look(true);
  p.late();
  assert.deepEqual(p.log, ['lost', 'stuck'], 'the words stand there already');
  for (const i of [0, 1]) p.tell(i, 'contextrestored');
  assert.equal(p.log.includes('taken back'), false, 'nothing is drawn yet');
  p.drawn();
  p.drawn();
  assert.deepEqual(p.log.slice(3), ['shown', 'taken back']);
  p.tell(0, 'contextlost');
  p.late();
  assert.equal(p.log.at(-1), 'stuck', 'the next time it says it again');
  p.stop();
});

test('what is kept aside is painted anew after a loss: the discs of the figurines and what the walls hide', (t) => {
  const context: unknown = new Proxy({}, { get: (_o, k) => (k === 'createImageData' ? () => ({ data: [] }) : k === 'canvas' ? { width: 1, height: 1 } : () => undefined), set: () => true });
  let made = 0;
  const real = globalThis.document;
  t.after(() => { globalThis.document = real; });
  globalThis.document = { createElement: () => (made++, { width: 0, height: 0, getContext: () => context }) } as unknown as Document;

  let painted = 0;
  const discs = createDiscs();
  const disc = (): void => discs.draw(context as CanvasRenderingContext2D, { key: 'mira', paint: () => void painted++ }, 0, 0, 20, 1, false);
  const wire = new Map<string, (v: unknown) => void>();
  const sight = createMapSight({ store: { wire: { on: (n: string, fn: (v: unknown) => void) => wire.set(n, fn) } } } as never, 20, 20);
  wire.get('walls')!({ areas: [[[0, 0], [5, 0], [5, 5], [0, 5]]], seen: { cols: 2, rows: 2, bits: btoa('\x0f') }, doors: [] });
  const fog = (): number => { const n = made; sight.flat(context as CanvasRenderingContext2D, 10); return made - n; };

  disc();
  assert.ok(fog() > 0);
  disc();
  assert.equal(painted, 1);
  assert.equal(fog(), 0, 'kept from frame to frame');
  lose();
  disc();
  assert.equal(painted, 2);
  assert.ok(fog() > 1, 'the memory of what was seen and the sheets');
  assert.equal(fog(), 0);
});

test('a page looked at again gives the browser its time anew before it is called stuck', () => {
  const p = page(1);
  p.tell(0, 'contextlost');
  p.look(false);
  const old = p.timer();
  p.look(true);
  assert.ok(p.timer() !== null && p.timer() !== old, 'counted from the look');
  p.tell(0, 'contextrestored');
  assert.equal(p.timer(), null);
  p.look(true);
  assert.equal(p.timer(), null, 'nothing is lost: nothing to wait for');
  p.stop();
});

/** Canvases that can be taken one by one; `said`: whether the browser tells of it. */
function takable() {
  const made: Array<EventTarget & { lost: boolean; width: number; height: number; getContext(): unknown }> = [];
  const make = () => {
    const c = Object.assign(new EventTarget(), { lost: false, width: 0, height: 0, getContext: () => g });
    const own: Record<string | symbol, unknown> = { canvas: c, isContextLost: () => c.lost, createImageData: () => ({ data: [] }) };
    const g: unknown = new Proxy(own, { get: (o, k) => (k in o ? o[k] : () => undefined), set: (o, k, v) => { o[k] = v; return true; } });
    made.push(c);
    return c;
  };
  return { made, make };
}

test('a canvas kept aside that went alone is never trusted again, and the page draws anew', (t) => {
  const { make } = takable();
  const c = aside(make() as unknown as HTMLCanvasElement);
  const g = c.getContext('2d');
  let drawn = 0;
  t.after(onAsideLost(() => drawn++));
  assert.equal(isWhole(g), true);
  const at = canvasTurn();
  c.dispatchEvent(new Event('contextlost'));
  assert.equal(drawn, 1);
  assert.equal(canvasTurn(), at + 1);
  assert.equal(isWhole(g), false, 'back it is empty, whatever it says of itself');
  forgetAside();
  assert.equal(drawn, 2, 'a page looked at again');
  assert.equal(isWhole(null), false);
});

test('the darkness of the walls: a picture gone without a word is not laid; with no canvas at all the map is dark', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { made, make } = takable();
  const real = globalThis.document;
  t.after(() => { globalThis.document = real; });
  let broken = false;
  globalThis.document = { createElement: () => Object.assign(make(), { lost: broken }) } as unknown as Document;
  const wire = new Map<string, (v: unknown) => void>();
  const sight = createMapSight({ store: { wire: { on: (n: string, fn: (v: unknown) => void) => wire.set(n, fn) } } } as never, 20, 20);
  wire.get('walls')!({ areas: [[[0, 0], [5, 0], [5, 5], [0, 5]]], seen: { cols: 2, rows: 2, bits: btoa('\x0f') }, doors: [] });
  const paint = (): { laid: unknown[]; filled: number } => {
    const laid: unknown[] = [];
    let filled = 0;
    const own: Record<string | symbol, unknown> = { drawImage: (c: unknown) => laid.push(c), fillRect: () => void filled++ };
    sight.flat(new Proxy(own, { get: (o, k) => (k in o ? o[k] : () => undefined), set: (o, k, v) => { o[k] = v; return true; } }) as unknown as CanvasRenderingContext2D, 10);
    return { laid, filled };
  };
  const [first] = paint().laid;
  assert.deepEqual(paint().laid, [first], 'kept');
  (first as { lost: boolean }).lost = true;
  const [second] = paint().laid;
  assert.ok(second !== first, 'made anew');
  assert.equal((second as { lost: boolean }).lost, false);
  broken = true;
  for (const c of made) c.lost = true;
  assert.ok(paint().filled > 0, 'dark all over, nothing cleared in it by a picture');
  t.mock.timers.tick(RETRY_MS);
  t.mock.timers.tick(RETRY_MS);
});

test('a canvas found gone only as it is laid leaves the map dark, and the page says so', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { make } = takable();
  const real = globalThis.document;
  t.after(() => { globalThis.document = real; });
  globalThis.document = { createElement: () => make() } as unknown as Document;
  const wire = new Map<string, (v: unknown) => void>();
  const sight = createMapSight({ store: { wire: { on: (n: string, fn: (v: unknown) => void) => wire.set(n, fn) } } } as never, 20, 20);
  wire.get('walls')!({ areas: [[[0, 0], [5, 0], [5, 5], [0, 5]]], seen: { cols: 2, rows: 2, bits: btoa('\x0f') }, doors: [] });
  const log: string[] = [];
  let lazy = true;
  const own: Record<string | symbol, unknown> = { drawImage: (c: { lost: boolean }) => { log.push('laid'); if (lazy) c.lost = true; }, fillRect: () => log.push('filled') };
  const look = (): void => sight.flat(new Proxy(own, { get: (o, k) => (k in o ? o[k] : () => undefined), set: (o, k, v) => { o[k] = v; return true; } }) as unknown as CanvasRenderingContext2D, 10);
  look();
  assert.deepEqual(log, ['laid', 'filled']);
  assert.equal(starved(), false, 'one canvas gone is no want of memory');
  t.mock.timers.tick(RETRY_SOON_MS);
  look();
  assert.equal(starved(), true, 'dark after a new try too');
  lazy = false;
  t.mock.timers.tick(RETRY_MS);
  look();
  t.mock.timers.tick(RETRY_MS);
  assert.equal(starved(), false);
});

test('a page with no canvas for its fog says so when a new try fails too, tries later and later, and takes the words back when it draws', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const said: boolean[] = [];
  let room = false;
  let tries = 0;
  t.after(onStarved(() => said.push(starved())));
  const draw = (): void => { if (!room) noCanvas(); };
  t.after(onAsideLost(() => { tries++; draw(); }));
  draw();
  assert.deepEqual(said, []);
  const waits = [RETRY_SOON_MS, RETRY_MS, 2 * RETRY_MS, 4 * RETRY_MS, RETRY_MAX_MS, RETRY_MAX_MS];
  waits.forEach((ms, i) => {
    t.mock.timers.tick(ms - 1);
    assert.equal(tries, i, `not before ${ms}`);
    t.mock.timers.tick(1);
    assert.equal(tries, i + 1);
  });
  assert.deepEqual(said, [true]);
  room = true;
  t.mock.timers.tick(RETRY_MAX_MS);
  t.mock.timers.tick(RETRY_MS);
  assert.deepEqual(said, [true, false]);
  room = false;
  draw();
  t.mock.timers.tick(RETRY_SOON_MS - 1);
  assert.equal(tries, waits.length + 1);
  t.mock.timers.tick(1);
  assert.equal(tries, waits.length + 2, 'the next want begins anew');
  room = true;
  t.mock.timers.tick(RETRY_MS);
  t.mock.timers.tick(RETRY_MS);
});
