import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blend, clampView, FIT_PAD, fitView, lookToView, MAX_SCALE, panBy, toMap, toScreen, viewOnScreenChange, viewToLook, wheelFactor, zoomAt } from './view.ts';

const map = { w: 30, h: 45 };
const screen = { w: 1600, h: 900 };
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('the whole map fits with the pad around it and stands in the middle', () => {
  const v = fitView(map, screen);
  near(v.scale, (900 - 2 * FIT_PAD) / 45);
  const [x0, y0] = toScreen(v, screen, 0, 0);
  const [x1, y1] = toScreen(v, screen, 30, 45);
  near(y0, FIT_PAD);
  near(y1, 900 - FIT_PAD);
  near((x0 + x1) / 2, 800);
});

test('panels at the sides: the map stands in the part they leave free', () => {
  const v = fitView(map, screen, { left: 400, top: 60, bottom: 100 });
  const [x0, y0] = toScreen(v, screen, 0, 0);
  const [x1, y1] = toScreen(v, screen, 30, 45);
  near((x0 + x1) / 2, 400 + 600);
  near(y0, 60 + FIT_PAD);
  near(y1, 900 - 100 - FIT_PAD);
});

test('screen and map points are each other\'s inverse', () => {
  const v = { x: 12, z: 30, scale: 55 };
  const [px, py] = toScreen(v, screen, 3.5, 41);
  const [x, z] = toMap(v, screen, px, py);
  near(x, 3.5);
  near(z, 41);
});

test('a zoom keeps the point under the pointer and stops at the limits', () => {
  const v = fitView(map, screen);
  const at = toMap(v, screen, 300, 200);
  const z = zoomAt(v, screen, map, 300, 200, 2);
  near(z.scale, v.scale * 2);
  const after = toMap(z, screen, 300, 200);
  near(after[0], at[0]);
  near(after[1], at[1]);
  assert.equal(zoomAt(v, screen, map, 300, 200, 1e6).scale, MAX_SCALE);
  near(zoomAt(v, screen, map, 300, 200, 1e-6).scale, v.scale * 0.5);
});

test('a pan follows the pointer; the map cannot leave the screen', () => {
  const v = { x: 15, z: 20, scale: 40 };
  const p = panBy(v, 80, -40);
  near(p.x, 13);
  near(p.z, 21);
  const far = clampView(panBy(v, -1e6, 0), screen, map);
  const [left] = toScreen(far, screen, 30, 0);
  near(left, 80);
});

test('blend goes the scale evenly; the wheel zooms in on a notch up', () => {
  const b = blend({ x: 0, z: 0, scale: 10 }, { x: 10, z: 20, scale: 40 }, 0.5);
  near(b.scale, 20);
  near(b.x, 5);
  assert.ok(wheelFactor(-100) > 1.15 && wheelFactor(-100) < 1.25);
  assert.ok(wheelFactor(100) < 1);
  near(wheelFactor(-3, 1), wheelFactor(-99));
});

test('«Смотрите сюда» keeps the point and the height of the map shown on another screen', () => {
  const look = viewToLook({ x: 12, z: 30, scale: 40 }, { w: 1440, h: 900 });
  assert.deepEqual(look.target, [12, 0, 30]);
  const v = lookToView(look, { w: 390, h: 450 });
  near(v.x, 12);
  near(v.z, 30);
  near(450 / v.scale, 900 / 40);
});

test('a screen change fits the whole map again only while nothing set another view (REVIEW-2: «Смотрите сюда»)', () => {
  const wide = { w: 1600, h: 900 };
  const narrow = { w: 1200, h: 900 };
  // still the whole map: fitted to the new screen and panels
  assert.deepEqual(viewOnScreenChange(fitView(map, wide), true, false, map, narrow, { right: 300 }), fitView(map, narrow, { right: 300 }));
  // the GM's view (or a hand's): kept, only held within limits
  const gm = { x: 12, z: 30, scale: 60 };
  assert.deepEqual(viewOnScreenChange(gm, false, false, map, narrow), clampView(gm, narrow, map));
  // a glide on its way is not cut short by a fit
  assert.deepEqual(viewOnScreenChange(gm, true, true, map, narrow), clampView(gm, narrow, map));
});

test('beside a wide panel the whole map fits even below the usual limit of zooming out', () => {
  const s = { w: 1024, h: 768 };
  const inset = { right: 610 };
  const map = { w: 60, h: 30 };
  const fitted = fitView(map, s, inset);
  assert.deepEqual(clampView(fitted, s, map, inset), fitted);
  assert.ok(clampView(fitted, s, map).scale > fitted.scale, 'without the panel the limit holds');
  // the next turn of the wheel does not throw the view back to that limit
  assert.ok(zoomAt(fitted, s, map, 200, 300, 1.1, inset).scale <= fitted.scale * 1.1 + 1e-9);
});
