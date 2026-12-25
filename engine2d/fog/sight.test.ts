// What of a large figurine stands behind a wall does not shine through the memory of a player's page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachSight2d } from './sight.ts';

const VIEW = { areas: [[[0, 0], [5, 0], [5, 5], [0, 5]]], seen: { cols: 2, rows: 2, bits: btoa('\x0f') }, doors: [] };

/** A page of a map 20 × 20 m with cells of 1.5 m and one figurine of the radius given; what is drawn on the fog is written down. */
function page(t: { after(fn: () => void): void }, role: 'gm' | 'player', radius: number) {
  const log: string[] = [];
  const context = (canvas: { name: string }): unknown => {
    const props: Record<string, unknown> = { canvas };
    return new Proxy(props, {
      get: (_t, key) => (key in props ? props[key as string] : (...a: Array<{ name?: string }>) => {
        if (key === 'createImageData') return { data: [] };
        if (canvas.name !== 'screen') return undefined;
        if (key === 'arc') log.push(`disc ${a.slice(0, 3).join(' ')}`);
        if (key === 'clearRect') log.push('cleared');
        if (key === 'drawImage' && a[0].name === 'map') log.push('bare map');
        return undefined;
      }),
      set: (_t, key, v) => (props[key as string] = v, true),
    });
  };
  const real = globalThis.document;
  t.after(() => { globalThis.document = real; });
  globalThis.document = { createElement: () => {
    const c: Record<string, unknown> = { width: 1, height: 1, name: 'sheet' };
    return Object.assign(c, { getContext: () => context(c as never) });
  } } as unknown as Document;
  const wire = new Map<string, (v: unknown) => void>();
  let draw: (g: unknown, f: unknown) => void = () => {};
  let moved: () => void = () => {};
  const marked: string[] = [];
  const at = { x: 6, z: 3 };
  const ctx = {
    size: { w: 20, h: 20 }, map: { grid: { step: 1.5 } }, image: { name: 'map' }, floors: { now: () => ({ id: null }) }, editing: () => false,
    markDirty: (l: string) => marked.push(l), addDraw: (_l: string, fn: typeof draw) => (draw = fn, () => {}),
  };
  const tokens = { ids: () => ['t1'], visual: () => ({ ...at, radius, facing: 0, alpha: 1 }), onDraw: (fn: () => void) => (moved = fn, () => {}) };
  attachSight2d({ ctx, role, store: { wire: { on: (n: string, fn: (v: unknown) => void) => wire.set(n, fn) } } } as never, tokens as never);
  return {
    log, marked, at, move: () => moved(),
    look: () => { wire.get('walls')!(VIEW); marked.length = 0; },
    paint: () => { log.length = 0; draw(context({ name: 'screen' }), { view: { scale: 10 }, toScreen: () => [0, 0] }); return log; },
  };
}

test('a figurine of several cells: under its disc the bare map lies where only the memory shows; one of a cell costs nothing', (t) => {
  const big = page(t, 'player', 1.4);
  assert.deepEqual(big.paint(), [], 'a map without walls hides nothing');
  big.look();
  const got = big.paint();
  assert.match(got[0], /^disc 60 30 18\.9/);
  assert.deepEqual(got.slice(1), ['cleared', 'bare map']);
  const small = page(t, 'player', 0.7);
  small.look();
  assert.deepEqual(small.paint(), []);
});

test('the darkness is put together again when the large one moves, and only then', (t) => {
  const big = page(t, 'player', 1.4);
  big.look();
  big.move();
  big.move();
  assert.deepEqual(big.marked, ['fog']);
  big.at.x = 7;
  big.move();
  assert.deepEqual(big.marked, ['fog', 'fog']);
  const gm = page(t, 'gm', 1.4);
  gm.look();
  gm.move();
  assert.deepEqual(gm.marked, []);
});
