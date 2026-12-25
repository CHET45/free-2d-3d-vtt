import assert from 'node:assert/strict';
import { test } from 'node:test';
import { borderOf, planShift, shakeWithin, shiftOf, snapView, type Kept } from './shift.ts';
import { toScreen, type View } from './view.ts';

const S = { w: 1280, h: 800 };
const at = (x: number, z = 10, scale = 40): View => ({ x, z, scale });

test('the corner of the map stands on a whole device pixel, no farther than half a one from where it was', () => {
  for (const dpr of [1, 1.25, 1.5, 2]) {
    for (const v of [at(21.737, 14.219, 47.3), at(-3.1, 0.01, 6.77), at(88.8, 59.9, 400)]) {
      const s = snapView(v, S, dpr);
      const [was, now] = [toScreen(v, S, 0, 0), toScreen(s, S, 0, 0)];
      for (const i of [0, 1]) {
        assert.ok(Math.abs(now[i] * dpr - Math.round(now[i] * dpr)) < 1e-6, `${dpr}: ${now}`);
        assert.ok(Math.abs(now[i] - was[i]) * dpr <= 0.5 + 1e-6);
      }
      assert.equal(s.scale, v.scale);
    }
  }
});

test('a shift goes with the map, in whole device pixels; another scale has none', () => {
  assert.deepEqual(shiftOf(at(10), at(9, 10.5), 1), [40, -20]);
  assert.deepEqual(shiftOf(at(10), at(10), 2), [0, 0]);
  const [a, b] = [snapView(at(10.013), S, 1.25), snapView(at(10.377), S, 1.25)];
  assert.ok(Number.isInteger(Math.round(shiftOf(a, b, 1.25)![0] * 1.25 * 1e6) / 1e6));
  assert.equal(shiftOf(at(10), at(10, 10, 41), 1), null);
});

test('a hand that goes on draws one group a picture at most, and what is on the screen is always drawn', () => {
  const border = borderOf(S);
  const groups: Kept[] = Array.from({ length: 3 }, () => ({ view: at(10), pad: border }));
  let drawn = 0;
  for (let i = 1; i <= 200; i++) {
    const now = at(10 - (i * 12) / 40);
    const plan = planShift(groups, now, 12, border, 1);
    plan.forEach((pad, n) => {
      if (pad !== null) groups[n] = { view: now, pad };
    });
    assert.ok(plan.filter((p) => p !== null).length <= 1, `picture ${i}`);
    for (const g of groups) assert.ok(Math.abs(shiftOf(g.view!, now, 1)![0]) <= g.pad, `picture ${i} shows what was not drawn`);
    drawn += plan.filter((p) => p !== null).length;
  }
  // three groups at every picture before; the border is narrow on purpose (borderOf), so a sixth of them and not less
  assert.ok(drawn < 200 * 3 / 5, String(drawn));
});

test('a zoom draws every group without the border, and so does a hand too fast for it', () => {
  const groups: Kept[] = [{ view: at(10), pad: 160 }, { view: at(10), pad: 160 }, { view: null, pad: 0 }];
  assert.deepEqual(planShift(groups, at(10, 10, 44), 0, 160, 1), [0, 0, 0]);
  assert.deepEqual(planShift(groups.slice(0, 2), at(0), 400, 160, 1), [0, 0]);
});

test('a map at rest draws nothing', () => {
  assert.deepEqual(planShift([{ view: at(10), pad: 0 }, { view: at(10), pad: 160 }], at(10), 0, 160, 1), [null, null]);
});

test('a shake moves the map no farther than the darkness over it was drawn', () => {
  assert.deepEqual(shakeWithin([32, -20], [0, 0], 96), [32, -20]);
  assert.deepEqual(shakeWithin([32, -20], [-80, 0], 96), [16, -20]);
  assert.deepEqual(shakeWithin([32, -20], [96, -100], 96), [0, 0]);
  assert.deepEqual(shakeWithin([32, -20], [0, 0], 0), [0, 0]);
});
