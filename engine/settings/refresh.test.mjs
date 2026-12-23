// engine/settings/refresh.test.mjs
// The display's refresh period, learnt from the page's own animation frames: an interval that starts at a frame the
// page did not draw holds no work, only the display (or the browser's cap); drawn frames can only prove it shorter.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REFRESH_DEFAULT_MS, REFRESH_MIN_SAMPLES, createRefresh, refreshLines } from './refresh.ts';

function feed(r, list, t0 = 1000) {
  let t = t0;
  for (const [n, ms, drawn] of list) {
    for (let i = 0; i < n; i++) {
      t += ms;
      r.frame(t, drawn);
    }
  }
  return t;
}
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.05, `${why}: ${a} vs ${b}`);

test('nothing measured: a 60 Hz display is assumed', () => {
  near(createRefresh().period(), REFRESH_DEFAULT_MS, 'default');
  near(REFRESH_DEFAULT_MS, 1000 / 60, '60 Hz');
});

test('idle frames give the period of 50, 60, 120 and 144 Hz displays and of a 30 Hz cap', () => {
  for (const hz of [30, 50, 60, 120, 144]) {
    const r = createRefresh();
    feed(r, [[200, 1000 / hz, false]]);
    near(r.period(), 1000 / hz, `${hz} Hz`);
  }
});

test('heavy drawn frames never pass for the display: a slow page on 60 Hz is not a 30 Hz display', () => {
  const r = createRefresh();
  feed(r, [[600, 33.3, true]]);
  near(r.period(), REFRESH_DEFAULT_MS, 'drawn 33 ms frames prove nothing about a longer period');
  // but frames drawn faster than 60 a second prove a faster display
  const fast = createRefresh();
  feed(fast, [[600, 1000 / 144, true]]);
  near(fast.period(), 1000 / 144, '144 Hz from drawn frames alone');
});

test('the interval after an idle frame counts even when the next frame is drawn; one after a drawn frame does not', () => {
  const r = createRefresh();
  // bursts of 3 drawn frames at 50 ms (heavy), each after 5 idle frames at 20 ms (50 Hz)
  const bursts = [];
  for (let i = 0; i < 40; i++) bursts.push([5, 20, false], [3, 50, true]);
  feed(r, bursts);
  near(r.period(), 20, 'the idle frames and the first frame after them measure the display');
});

test('a jittery 60 Hz display and a few long gaps still read as 60 Hz; gaps over 100 ms are not a period', () => {
  const r = createRefresh();
  const list = [];
  for (let i = 0; i < 100; i++) list.push([1, 16.2 + (i % 5) * 0.2, false]);
  list.push([5, 3000, false]);
  feed(r, list);
  near(r.period(), 16.6, 'median of the jitter');
});

test('it keeps learning: a display switched from 60 to 30 Hz (a laptop on battery) is followed', () => {
  const r = createRefresh();
  feed(r, [[200, 1000 / 60, false], [200, 1000 / 30, false]]);
  near(r.period(), 1000 / 30, 'the recent frames win');
});

test('too few idle frames fall back to the drawn evidence, then the default', () => {
  const r = createRefresh();
  feed(r, [[REFRESH_MIN_SAMPLES - 1, 1000 / 30, false]]);
  near(r.period(), REFRESH_DEFAULT_MS, 'not enough to believe a 30 Hz display');
});

test('the slow and cheap lines follow the period, never under 26 and 18 ms', () => {
  const hz60 = refreshLines(1000 / 60);
  assert.equal(hz60.slow, 26);
  near(hz60.cheap, 18.33, '60 Hz: a frame on every refresh is cheap');
  assert.deepEqual(refreshLines(1000 / 144), { slow: 26, cheap: 18 });
  assert.deepEqual(refreshLines(1000 / 120), { slow: 26, cheap: 18 });
  const hz50 = refreshLines(20);
  assert.equal(hz50.slow, 30);
  near(hz50.cheap, 22, '50 Hz: 20 ms frames are cheap');
  const cap = refreshLines(1000 / 30);
  near(cap.slow, 50, 'a 30 Hz cap: 33 ms frames are what the display allows, not slow');
  near(cap.cheap, 36.67, 'and they are cheap');
  // the bases can be given (the probe keeps its own)
  assert.equal(refreshLines(1000 / 60, 25, 18).slow, 25);
  assert.equal(refreshLines(1000 / 144, 25, 18).cheap, 18);
});
