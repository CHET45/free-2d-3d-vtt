import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../model.ts';
import { boxPoly, centroidOf, fitsPiece, splitPoly, thinnest, volumeOf } from './polytope.ts';
import { BREAK_STYLES, colorsFor, defaultPieces, inferBreakStyle, innerColor, shatterCells } from './shatter.ts';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('a box cut by a plane: two closed convex halves whose volumes add up, the cut face closing each', () => {
  const box = boxPoly([0.5, 1, 0.25], [1, 2, 3]);
  assert.ok(Math.abs(volumeOf(box) - 1) < 1e-12);
  assert.deepEqual(centroidOf(box).map((x) => Math.round(x * 1e9) / 1e9), [1, 2, 3]);
  const n: Vec3 = [0.3, 1, -0.2];
  const [a, b] = splitPoly(box, n, 0.3 * 1 + 2.1 - 0.2 * 3);
  assert.ok(a && b);
  assert.ok(Math.abs(volumeOf(a) + volumeOf(b) - 1) < 1e-9);
  assert.ok(fitsPiece(a) && fitsPiece(b));
  assert.equal(a.f.length, 6, 'four sides, an end and the cut');
  // a plane that misses leaves the box whole on one side
  assert.deepEqual(splitPoly(box, [0, 1, 0], 10), [box, null]);
  assert.deepEqual(splitPoly(box, [0, 1, 0], -10), [null, box]);
  // a plane through a face leaves nothing on its far side
  assert.deepEqual(splitPoly(box, [0, 1, 0], 3), [box, null]);
  assert.ok(Math.abs(thinnest(box) - 0.5) < 1e-12);
});

test('every style gives cells that fit a piece, keep the volume (cardboard and a bulky wooden or steel thing: their sides), stay within the count, and repeat for a seed', () => {
  const half: Vec3 = [0.6, 0.45, 0.3];
  for (const style of BREAK_STYLES) {
    const count = defaultPieces(style, half);
    const make = () => shatterCells({ style, half, hit: [0.2, 0.1, 0.3], dir: [0, 0, -1], rand: rng(7), count });
    const cells = make();
    assert.deepEqual(cells, make());
    assert.ok(cells.length >= 2 && cells.length <= count + 1, `${style}: ${cells.length} of ${count}`);
    for (const c of cells) assert.ok(fitsPiece(c.poly), style);
    const v = cells.reduce((s, c) => s + volumeOf(c.poly), 0) / (8 * half[0] * half[1] * half[2]);
    if (style === 'card' || style === 'wood' || style === 'metal') assert.ok(v < 0.7, `${style}: ${v}`);
    else assert.ok(Math.abs(v - 1) < 1e-6, `${style}: ${v}`);
  }
});

test('the style of a thing: its material, then its name and line, then its colour, else stone', () => {
  assert.equal(inferBreakStyle({ name: 'Стеклянная перегородка' }), 'glass');
  assert.equal(inferBreakStyle({ name: 'Перегородка', mats: [{ mat: 'glass', w: 1 }] }), 'glass');
  assert.equal(inferBreakStyle({ name: 'Ящик' }), 'wood');
  assert.equal(inferBreakStyle({ name: 'Дверь', note: 'Стальная дверь с табличкой' }), 'metal');
  assert.equal(inferBreakStyle({ name: 'Стеллаж', note: 'Узкий стеллаж у прохода' }), 'metal');
  assert.equal(inferBreakStyle({ name: 'Клетка' }), 'metal');
  assert.equal(inferBreakStyle({ name: 'Груз', note: 'Тяжёлый бетонный противовес' }), 'stone');
  assert.equal(inferBreakStyle({ name: 'Картонная коробка' }), 'card');
  assert.equal(inferBreakStyle({ name: 'Столб' }), 'stone', 'a post is no table');
  assert.equal(inferBreakStyle({ name: 'Штука', mats: [{ mat: 'metal', w: 3 }, { mat: 'matte', w: 1 }] }), 'metal');
  assert.equal(inferBreakStyle({ name: 'Штука', colors: ['#a07a4a'] }), 'wood');
  assert.equal(inferBreakStyle({ name: 'Штука', colors: ['#222428'] }), 'metal');
  assert.equal(inferBreakStyle({ name: 'Штука', colors: ['#9a9a9a'] }), 'stone');
  assert.equal(inferBreakStyle({}), 'stone');
});

test('the fresh break: lighter stone and wood, darker metal, the same glass', () => {
  assert.equal(innerColor('glass', '#a8d8e8'), '#a8d8e8');
  assert.ok(parseInt(innerColor('stone', '#808080').slice(1, 3), 16) > 0x80);
  assert.ok(parseInt(innerColor('metal', '#808080').slice(1, 3), 16) < 0x80);
});

test('the colours of a wreck: steel and glass take the colour of their steel or glass parts first', () => {
  const parts = [{ color: '#ffffff', mat: 'matte' as const, w: 5 }, { color: '#2f5fa8', mat: 'metal' as const, w: 1 }, { color: '#a8d8e8', mat: 'glass' as const, w: 0.5 }];
  assert.deepEqual(colorsFor('metal', parts), ['#2f5fa8', '#ffffff', '#a8d8e8']);
  assert.deepEqual(colorsFor('glass', parts), ['#a8d8e8', '#ffffff', '#2f5fa8']);
  assert.deepEqual(colorsFor('stone', parts), ['#ffffff', '#2f5fa8', '#a8d8e8']);
});
