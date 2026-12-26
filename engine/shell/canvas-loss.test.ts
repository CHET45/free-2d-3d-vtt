// The canvases a browser takes away: hidden from the first loss to the last return, what is kept aside made anew
// (canvas-loss.ts, and those who ask `canvasTurn`).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMapSight } from '../fog/view.ts';
import { createDiscs } from '../../engine2d/tokens/discs.ts';
import { aside, canvasTurn, forgetAside, isWhole, onAsideLost, watchCanvasLoss } from './canvas-loss.ts';

function page(n: number) {
  const canvases = Array.from({ length: n }, () => new EventTarget());
  const log: string[] = [];
  let timer: (() => void) | null = null;
  let seen = true;
  const stop = watchCanvasLoss(canvases, {
    lost: () => log.push('lost'), back: () => log.push(`back ${canvasTurn()}`), stuck: () => log.push('stuck'),
    after: (fn) => { timer = fn; return () => { timer = null; }; }, visible: () => seen,
  });
  return {
    log, stop, look: (on: boolean) => { seen = on; }, late: () => { const fn = timer; timer = null; fn?.(); },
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
});
