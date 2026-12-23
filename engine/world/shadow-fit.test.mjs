// engine/world/shadow-fit.test.mjs
// The moving shadow map follows the view: a square in the sun's space around what the camera sees of the scene, its
// side one of a few steps per doubling, its corner on its own texel grid, kept while the view stays inside it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIT_MARGIN, FIT_MIN_M, SIDE_STEPS, fitFor, holds, needRect } from './shadow-fit.ts';

const SCENE = { minX: -45, minY: -45, maxX: 45, maxY: 45 };
const rect = (minX, minY, maxX, maxY) => ({ minX, minY, maxX, maxY });
const onGrid = (v, texel) => Math.abs(v / texel - Math.round(v / texel)) < 1e-9;

test('needRect: the box of the view points, clamped to the scene; null when the view misses the scene', () => {
  assert.deepEqual(needRect([[0, 0], [10, 4], [-2, 30]], SCENE), rect(-2, 0, 10, 30));
  assert.deepEqual(needRect([[-100, -3], [100, 3]], SCENE), rect(-45, -3, 45, 3), 'a far horizon is cut at the scene');
  assert.equal(needRect([[100, 100], [120, 130]], SCENE), null);
  assert.equal(needRect([], SCENE), null);
});

test('a new fit holds the need with a margin, its side one of the steps (not under the minimum), its corner on its texels', () => {
  const need = rect(3.3, -7.1, 15.2, 2.9);
  const f = fitFor(need, null, 2048);
  assert.ok(holds(f, need));
  const k = Math.log2(f.size) * SIDE_STEPS;
  assert.ok(Math.abs(k - Math.round(k)) < 1e-9, `side ${f.size}`);
  assert.ok(f.size >= (15.2 - 3.3) * FIT_MARGIN);
  assert.ok(f.size / 2 ** (1 / SIDE_STEPS) < (15.2 - 3.3) * FIT_MARGIN, 'the smallest such side');
  const texel = f.size / 2048;
  assert.ok(onGrid(f.minX, texel) && onGrid(f.minY, texel));
  assert.equal(fitFor(rect(0, 0, 0.5, 0.5), null, 2048).size, FIT_MIN_M);
});

test('the fit is kept while the view stays inside it: a small pan or turn renders no map', () => {
  const f = fitFor(rect(0, 0, 12, 10), null, 2048);
  assert.equal(fitFor(rect(0.5, 0.4, 12.4, 10.2), f, 2048), f, 'the same object');
  assert.equal(fitFor(rect(2, 2, 9, 8), f, 2048), f, 'a little closer: still within twice what is needed');
});

test('a view that leaves the fit gets a new one of the same texel, on the same grid: shadows do not crawl', () => {
  const f = fitFor(rect(0, 0, 12, 10), null, 2048);
  const g = fitFor(rect(9, 1, 21, 11), f, 2048);
  assert.notEqual(g, f);
  assert.equal(g.size, f.size);
  const texel = f.size / 2048;
  assert.ok(onGrid(g.minX - f.minX, texel) && onGrid(g.minY - f.minY, texel));
});

test('a view much smaller than the fit gets a smaller, sharper one; a larger one a larger', () => {
  const f = fitFor(rect(-30, -30, 30, 30), null, 2048);
  const g = fitFor(rect(0, 0, 6, 6), f, 2048);
  assert.ok(g.size < f.size / 2, `${g.size} after ${f.size}`);
  const h = fitFor(rect(-40, -40, 40, 40), g, 2048);
  assert.ok(holds(h, rect(-40, -40, 40, 40)));
});
