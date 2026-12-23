// engine/settings/governor.test.mjs
// The frame-time governor's decisions on synthetic frame times: what it lowers, in which order, when, within the
// player's ceiling, and when it gives the picture back; on displays of 50, 60, 120 and 144 Hz and a 30 Hz cap; on a
// page that draws in short bursts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GOV_BACKOFF_MAX_MS, GOV_BURST_SKIP, GOV_LOWER_MS, GOV_MAX_INTERVAL_MS, GOV_RESTORE_WAIT_MS, GOV_SAMPLE_AGE_MS,
  GOV_SETTLE, GOV_STAND_DOWN_MS, GOV_WINDOW,
  createGovernor, ladder,
} from './governor.ts';
import { PRESETS, lowerWithin } from './quality.ts';

const RANK = { off: 0, large: 1, all: 2 };
const HZ60 = 1000 / 60;
/** Drawn frames at the start of a burst before the first measured interval. */
const LEAD = 1 + GOV_BURST_SKIP;

/** A host that keeps a ceiling and the lowering in force, as the quality control does. */
function host(ceiling = PRESETS.high) {
  const h = {
    ceil: { ...ceiling },
    lowering: null,
    calls: [],
    on: true,
    ceiling: () => ({ ...h.ceil }),
    lower(patch) {
      h.calls.push(patch);
      h.lowering = patch;
    },
    active: () => h.on,
    isLowered: () => h.lowering !== null,
    effective: () => (h.lowering ? lowerWithin(h.ceil, h.lowering) : { ...h.ceil }),
    /** The player chose other settings: the control drops the lowering. */
    choose(s) {
      h.ceil = { ...s };
      h.lowering = null;
    },
  };
  return h;
}

/**
 * A clock of animation frames: `drawn` frames `ms` apart, or frames the loop did not draw. As in a browser, the first
 * frame drawn after an undrawn one comes one refresh after it: an undrawn frame holds no work.
 */
function clock(g, t0 = 1000) {
  let t = t0;
  let idleAt = null;
  const c = {
    now: () => t,
    frames(n, ms, drawn = true) {
      for (let i = 0; i < n; i++) {
        t += drawn && idleAt !== null ? idleAt : ms;
        idleAt = drawn ? null : ms;
        g.frame(t, drawn);
      }
    },
    wait(ms) {
      t += ms;
    },
    /** The display idles `n` refreshes: the page draws nothing. */
    idle(n = 30, period = HZ60) {
      c.frames(n, period, false);
    },
  };
  return c;
}

/** A fresh governor on a 60 Hz display that has idled a moment (it knows the display), then a first slow window. */
function start(ceiling = PRESETS.high, period = HZ60) {
  const h = host(ceiling);
  const g = createGovernor(h);
  const c = clock(g);
  c.idle(30, period);
  return { h, g, c };
}
/** After a step, within the same burst: the settle frames, then one full window. */
const settleAndWindow = (c, ms) => c.frames(GOV_SETTLE + GOV_WINDOW, ms);
/** Drawn frames at `ms` until the level changes (at most `max`); the frames it took. */
function until(g, c, ms, max = 2000) {
  const l = g.level();
  let n = 0;
  while (g.level() === l && n < max) {
    c.frames(1, ms);
    n++;
  }
  return n;
}
/** Cheap frames until the level rises or `maxMs` passed, after a moment of idle; the time it took. */
function cheapUntil(g, c, maxMs, ms = HZ60) {
  const t = c.now();
  const l = g.level();
  c.idle(1);
  while (g.level() === l && c.now() < t + maxMs) c.frames(1, ms);
  return c.now() - t;
}
/** Slow frames (25 fps) until the level drops one rung. */
const lose = (g, c) => until(g, c, 40, 1000);

test('the ladder lowers the internal resolution first, then shadows, particles and decorative animation', () => {
  assert.deepEqual(ladder(PRESETS.high), [
    { scale: 0.85 },
    { scale: 0.7 },
    { scale: 0.7, shadows: 'large' },
    { scale: 0.7, shadows: 'off' },
    { scale: 0.7, shadows: 'off', particles: 0.5 },
    { scale: 0.7, shadows: 'off', particles: 0.5, decor: false },
  ]);
  assert.deepEqual(ladder(PRESETS.medium), [
    { scale: 0.7 },
    { scale: 0.6 },
    { scale: 0.6, shadows: 'off' },
    { scale: 0.6, shadows: 'off', particles: 0.25 },
    { scale: 0.6, shadows: 'off', particles: 0.25, decor: false },
  ]);
  // low has no shadows and no decor to give up: only what it still has
  assert.deepEqual(ladder(PRESETS.low), [{ scale: 0.6 }, { scale: 0.5 }, { scale: 0.5, particles: 0.25 }]);
  assert.deepEqual(ladder({ scale: 0.5, shadows: 'off', particles: 0.25, fx: 'low', decor: false, lights: false }), []);
  // a custom scale between the panel's steps steps down to the next one under it
  assert.deepEqual(ladder({ ...PRESETS.high, scale: 0.9 })[0], { scale: 0.85 });
});

test('every rung stays within the ceiling: nothing is ever raised above the player\'s choice', () => {
  const ceilings = [PRESETS.high, PRESETS.medium, PRESETS.low,
    { scale: 0.6, shadows: 'all', particles: 0.25, fx: 'high', decor: false, lights: true },
    { scale: 1, shadows: 'off', particles: 1, fx: 'low', decor: true, lights: false }];
  for (const c of ceilings) {
    for (const patch of ladder(c)) {
      const s = lowerWithin(c, patch);
      assert.ok(s.scale <= c.scale && s.particles <= c.particles, JSON.stringify([c, patch]));
      assert.ok(RANK[s.shadows] <= RANK[c.shadows]);
      assert.ok(!s.decor || c.decor);
      assert.equal(s.fx, c.fx, 'effect quality is not the governor\'s');
      assert.equal(s.lights, c.lights, 'extra lighting is not the governor\'s');
    }
  }
  assert.deepEqual(lowerWithin(PRESETS.low, { scale: 1, shadows: 'all', particles: 1, decor: true }), PRESETS.low);
});

test('sustained slow frames lower one rung per measured window, in the order of the ladder', () => {
  const { h, g, c } = start();
  c.frames(GOV_WINDOW + LEAD - 1, 60);
  assert.equal(g.level(), 0, 'the first intervals of the burst are not measured');
  c.frames(1, 60);
  assert.equal(g.level(), 1);
  assert.deepEqual(h.effective(), { ...PRESETS.high, scale: 0.85 });
  settleAndWindow(c, 55);
  assert.deepEqual(h.effective(), { ...PRESETS.high, scale: 0.7 });
  settleAndWindow(c, 50);
  assert.equal(h.effective().shadows, 'large', 'shadows only after the resolution');
  settleAndWindow(c, 45);
  settleAndWindow(c, 40);
  assert.equal(g.level(), 5);
  settleAndWindow(c, 35); // still slow, but faster than the 60 ms that started it: decor goes too
  assert.equal(g.level(), 6);
  assert.deepEqual(h.effective(), { ...PRESETS.high, scale: 0.7, shadows: 'off', particles: 0.5, decor: false });
  settleAndWindow(c, 30);
  assert.equal(g.level(), 6, 'the bottom: lowering helped, so it stays');
});

test('hitches are not a sustained drop: the median of the window decides', () => {
  const { h, c } = start();
  c.frames(LEAD, HZ60);
  for (let i = 0; i < 12; i++) {
    c.frames(3, HZ60);
    c.frames(2, 120); // a shader compile, a texture upload, a garbage collection
  }
  assert.deepEqual(h.calls, []);
  // exactly at the line is not over it
  c.frames(GOV_WINDOW * 2, GOV_LOWER_MS);
  assert.deepEqual(h.calls, []);
});

test('only frames drawn one after another are measured: idle gaps and undrawn frames say nothing', () => {
  const { h, g, c } = start();
  c.idle(3600);
  assert.deepEqual(h.calls, []);
  // a slow decorative loop drawing every eighth refresh: no frame follows a drawn one
  for (let i = 0; i < 400; i++) {
    c.frames(1, HZ60, true);
    c.idle(7);
  }
  assert.deepEqual(h.calls, []);
  // single clicks a few seconds apart: the time between them is idle time, not frame time
  for (let i = 0; i < 200; i++) {
    c.wait(3000);
    c.frames(1, HZ60, true);
    c.idle(1);
  }
  assert.deepEqual(h.calls, []);
  // nor do they count as cheap: lowered once, a thousand lone frames give nothing back
  c.frames(GOV_WINDOW + LEAD, 40);
  assert.equal(g.level(), 1);
  c.wait(GOV_RESTORE_WAIT_MS * 2);
  for (let i = 0; i < 1000; i++) {
    c.idle(1);
    c.frames(1, HZ60, true);
  }
  assert.equal(g.level(), 1);
});

test('an interval over a second (a hidden tab, a paused debugger) is not a frame time', () => {
  const { h, c } = start();
  c.frames(GOV_WINDOW * 3, GOV_MAX_INTERVAL_MS + 1);
  assert.deepEqual(h.calls, []);
});

test('the frames right after a step are not measured: new settings settle first', () => {
  const { g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  assert.equal(g.level(), 1);
  c.frames(GOV_SETTLE, 200); // compiles after the change
  c.frames(GOV_WINDOW, HZ60);
  assert.equal(g.level(), 1, 'the slow settle frames did not count');
});

// ── Bursts (render on demand) ────────────────────────────────────────────────

test('two-frame bursts with a heavy first frame never lower a High page', () => {
  const { h, c } = start();
  // an hour of single clicks: each burst a fresh shadow pass (40 ms) and one cheap frame, idle in between
  for (let i = 0; i < 3000; i++) {
    c.idle(40);
    c.frames(1, HZ60);
    c.frames(1, 40);
  }
  assert.deepEqual(h.calls, []);
});

test('three- and four-frame bursts with heavy first frames measure only their steady frames', () => {
  const { h, c } = start();
  for (let i = 0; i < 2000; i++) {
    c.idle(20);
    c.frames(1, HZ60);
    c.frames(2, 45); // the burst's own work: a shadow pass, an upload
    if (i % 2) c.frames(1, HZ60); // a four-frame burst's steady, cheap frame
  }
  assert.deepEqual(h.calls, []);
});

test('measured frames older than 25 s fall out: slow frames spread over minutes are not a window', () => {
  const { h, g, c } = start();
  // a drag of 12 slow frames (9 measured) every 30 s: never 60 measured within 25 s
  for (let i = 0; i < 60; i++) {
    c.wait(30_000);
    c.idle(1);
    c.frames(12, 40);
  }
  assert.deepEqual(h.calls, []);
  // the same drags every 2 s are a sustained drop
  for (let i = 0; i < 10 && g.level() === 0; i++) {
    c.wait(2000);
    c.idle(1);
    c.frames(12, 40);
  }
  assert.equal(g.level(), 1);
  assert.ok(GOV_SAMPLE_AGE_MS >= 20_000 && GOV_SAMPLE_AGE_MS <= 30_000);
});

// ── Giving back ──────────────────────────────────────────────────────────────

test('cheap frames give the picture back slowly: three cheap windows and ten seconds since the last step, one rung at a time', () => {
  const { h, g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  settleAndWindow(c, 40);
  assert.equal(g.level(), 2);
  // three cheap windows at once, within the same burst: about 3 s after the step
  c.frames(GOV_SETTLE + GOV_WINDOW * 3, HZ60);
  assert.equal(g.level(), 2, 'too soon after the last step');
  c.wait(GOV_RESTORE_WAIT_MS);
  c.idle(1);
  c.frames(LEAD + GOV_WINDOW, HZ60);
  assert.equal(g.level(), 1, 'one rung, the first window after ten seconds');
  assert.deepEqual(h.effective(), { ...PRESETS.high, scale: 0.85 });
  // two cheap windows are not enough
  c.wait(GOV_RESTORE_WAIT_MS);
  c.idle(1);
  c.frames(GOV_SETTLE + GOV_WINDOW * 2, HZ60); // the settle frames after the restore cover the burst's first ones
  assert.equal(g.level(), 1);
  c.frames(GOV_WINDOW, HZ60);
  assert.equal(g.level(), 0);
  assert.equal(h.lowering, null, 'back to the ceiling exactly');
  c.wait(GOV_RESTORE_WAIT_MS);
  c.frames(GOV_WINDOW * 6, 8);
  assert.equal(h.calls.at(-1), null);
  assert.equal(g.level(), 0);
});

test('without frames nothing is given back: an idle page keeps what it has until frames show they are cheap', () => {
  const { g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  c.idle(72_000);
  assert.equal(g.level(), 1);
  assert.ok(cheapUntil(g, c, 60_000) < 4000, 'the wait is long over: three cheap windows suffice');
  assert.equal(g.level(), 0);
});

test('frames between cheap and slow hold the level and start the cheap count over', () => {
  const { g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  c.wait(GOV_RESTORE_WAIT_MS * 3);
  c.idle(1);
  c.frames(GOV_SETTLE + GOV_WINDOW * 2, HZ60); // two cheap windows (the settle covers the burst's first frames)
  c.frames(GOV_WINDOW, 21); // a middling one
  c.frames(GOV_WINDOW * 2, HZ60); // two cheap again: not three in a row
  assert.equal(g.level(), 1);
  c.frames(GOV_WINDOW, HZ60);
  assert.equal(g.level(), 0);
});

test('a rung given back and lost again at once waits twice as long the next time, up to five minutes', () => {
  const { g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  const within = (ms, lo, why) => assert.ok(ms >= lo && ms < lo + 1500, `${why}: ${ms}`);
  within(cheapUntil(g, c, 600_000), GOV_RESTORE_WAIT_MS, 'the first restore after 10 s');
  assert.equal(g.level(), 0);
  lose(g, c);
  assert.equal(g.level(), 1, 'the restored rung was too expensive');
  within(cheapUntil(g, c, 600_000), GOV_RESTORE_WAIT_MS * 2, 'then 20 s');
  lose(g, c);
  within(cheapUntil(g, c, 600_000), GOV_RESTORE_WAIT_MS * 4, 'then 40 s');
  for (let i = 0; i < 6; i++) {
    lose(g, c);
    cheapUntil(g, c, 600_000);
  }
  lose(g, c);
  within(cheapUntil(g, c, 600_000), GOV_BACKOFF_MAX_MS, 'never more than five minutes');
  assert.equal(GOV_BACKOFF_MAX_MS, 300_000);
});

test('a slow window long after a restore is a new drop and does not double the wait', () => {
  const { g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  cheapUntil(g, c, 600_000);
  assert.equal(g.level(), 0);
  c.frames(GOV_SETTLE + GOV_WINDOW * 4, HZ60); // the restored settings hold for four windows
  lose(g, c);
  assert.equal(g.level(), 1);
  const took = cheapUntil(g, c, 600_000);
  assert.ok(took < GOV_RESTORE_WAIT_MS + 1500, `still the plain ten seconds: ${took}`);
});

// ── Displays ─────────────────────────────────────────────────────────────────

test('50 Hz: 20 ms frames are the display keeping up, so a rung lowered by a heavy stretch comes back', () => {
  const { g, c } = start(PRESETS.high, 20);
  c.frames(GOV_WINDOW * 10, 20);
  assert.equal(g.level(), 0, '20 ms never lowers');
  until(g, c, 40); // a big effect: every frame misses a refresh
  assert.equal(g.level(), 1);
  const took = cheapUntil(g, c, 120_000, 20);
  assert.equal(g.level(), 0, 'given back on 20 ms frames');
  assert.ok(took < GOV_RESTORE_WAIT_MS + 2000, `${took}`);
});

test('60 Hz: half the frames missing a refresh holds; most of them missing lowers', () => {
  const { g, c } = start();
  c.frames(LEAD, HZ60);
  for (let i = 0; i < 3600; i++) c.frames(1, i % 2 ? HZ60 : 2 * HZ60);
  assert.equal(g.level(), 0, 'a 16.7/33.3 mix near half: median 25, under the line');
  for (let i = 0; i < 300 && g.level() === 0; i++) c.frames(1, i % 10 < 7 ? 2 * HZ60 : HZ60);
  assert.equal(g.level(), 1, 'within a few windows');
});

test('120 Hz: a page at exactly 40 frames a second does not step by jitter; 30 a second lowers; 60 is cheap', () => {
  const { g, c } = start(PRESETS.high, 1000 / 120);
  c.frames(LEAD, 25);
  for (let i = 0; i < 6000; i++) c.frames(1, 25 + (i % 2 ? 0.05 : -0.05));
  assert.equal(g.level(), 0, '150 s on the 3-refresh line');
  c.frames(GOV_WINDOW, 1000 / 30);
  assert.equal(g.level(), 1);
  assert.ok(cheapUntil(g, c, 60_000, 1000 / 60) < GOV_RESTORE_WAIT_MS + 2000);
  assert.equal(g.level(), 0);
});

test('144 Hz: three refreshes a frame hold, four lower, two are cheap', () => {
  const p = 1000 / 144;
  const { g, c } = start(PRESETS.high, p);
  c.frames(LEAD + GOV_WINDOW * 10, 3 * p);
  assert.equal(g.level(), 0);
  c.frames(GOV_WINDOW, 4 * p);
  assert.equal(g.level(), 1);
  assert.ok(cheapUntil(g, c, 60_000, 2 * p) < GOV_RESTORE_WAIT_MS + 2000);
  assert.equal(g.level(), 0);
});

test('a 30 Hz cap seen in the idle frames: 33 ms frames never lower; only frames missing its refreshes do', () => {
  const cap = 1000 / 30;
  const { h, g, c } = start(PRESETS.high, cap);
  // ten minutes of play at the cap, with idle moments
  for (let i = 0; i < 100; i++) {
    c.frames(180, cap);
    c.idle(10, cap);
  }
  assert.deepEqual(h.calls, [], 'the page draws every refresh the display has');
  until(g, c, 2 * cap);
  assert.equal(g.level(), 1, '66 ms frames miss refreshes: lowering can help');
});

test('a cap it could not see (the page never idles): lowering that gained nothing is judged before decor goes', () => {
  const cap = 1000 / 30;
  const h = host();
  const g = createGovernor(h);
  const c = clock(g);
  const levels = [0];
  for (let i = 0; i < 3000 && !(levels.length > 1 && g.level() === 0); i++) {
    c.frames(1, cap);
    if (levels.at(-1) !== g.level()) levels.push(g.level());
  }
  assert.deepEqual(levels, [0, 1, 2, 3, 4, 5, 0], 'down to the rung before decor, then every rung back at once');
  assert.ok(!h.calls.some((p) => p?.decor === false), 'decor was never taken');
  // standing down: two minutes of capped frames lower nothing
  const t = c.now();
  while (c.now() < t + GOV_STAND_DOWN_MS - 1000) c.frames(GOV_WINDOW, cap);
  assert.equal(g.level(), 0);
  c.wait(1000);
  until(g, c, cap);
  assert.equal(g.level(), 1, 'tries again after the stand-down');
  for (let i = 0; i < 3000 && g.level() !== 0; i++) c.frames(1, cap);
  assert.equal(g.level(), 0);
  const t2 = c.now();
  while (c.now() < t2 + GOV_STAND_DOWN_MS * 2 - 1000) c.frames(GOV_WINDOW, cap);
  assert.equal(g.level(), 0, 'four minutes the second time');
});

test('a choice with decor off is judged at the bottom', () => {
  const ceiling = { ...PRESETS.high, decor: false };
  const h = host(ceiling);
  const g = createGovernor(h);
  const c = clock(g);
  c.idle(30);
  const levels = [0];
  for (let i = 0; i < 3000 && !(levels.length > 1 && g.level() === 0); i++) {
    c.frames(1, 40);
    if (levels.at(-1) !== g.level()) levels.push(g.level());
  }
  assert.deepEqual(levels, [0, 1, 2, 3, 4, 5, 0], 'all five rungs, then back: 40 ms never got faster');
});

// ── Ceilings, the switch, the host ───────────────────────────────────────────

test('a new choice of the player starts over from the new ceiling', () => {
  const { h, g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  settleAndWindow(c, 40);
  assert.equal(g.level(), 2);
  h.choose(PRESETS.medium);
  c.frames(1, 40);
  assert.equal(g.level(), 0);
  // the old window is gone and the new settings settle first
  c.frames(GOV_SETTLE + GOV_WINDOW - 1, 40);
  assert.equal(g.level(), 0);
  c.frames(1, 40);
  assert.equal(g.level(), 1);
  assert.deepEqual(h.effective(), { ...PRESETS.medium, scale: 0.7 });
});

test('while inactive (the switch off, the probe, a script\'s settings, a page still starting) it measures and lowers nothing', () => {
  const { h, g, c } = start();
  h.on = false;
  c.frames(GOV_WINDOW * 5, 40);
  assert.deepEqual(h.calls, []);
  h.on = true;
  c.frames(GOV_WINDOW + 1, 40); // a running burst: the first frame only takes the ceiling
  assert.equal(g.level(), 1);
  h.on = false;
  c.frames(1, 40);
  assert.equal(g.level(), 0);
  assert.equal(h.lowering, null);
  c.frames(GOV_WINDOW * 5, 40);
  assert.equal(h.calls.filter((p) => p !== null).length, 1);
  h.on = true;
  c.frames(GOV_WINDOW, 40);
  assert.equal(g.level(), 0);
  c.frames(1, 40);
  assert.equal(g.level(), 1);
});

test('a lowering dropped by someone else under the same ceiling (the switch off and on while idle) starts the governor over', () => {
  const { h, g, c } = start();
  c.frames(GOV_WINDOW + LEAD, 40);
  assert.equal(g.level(), 1);
  h.lowering = null;
  c.frames(1, 40);
  assert.equal(g.level(), 0);
  c.frames(GOV_SETTLE + GOV_WINDOW, 40);
  assert.deepEqual(h.lowering, { scale: 0.85 }, 'the first rung again, after the settle frames');
});

test('it never asks for a frame: no timer, no animation frame, only what it is told, through a whole descent and back', () => {
  const saved = { setTimeout, setInterval, requestAnimationFrame: globalThis.requestAnimationFrame };
  const refuse = () => {
    throw new Error('the governor must not schedule anything');
  };
  globalThis.setTimeout = refuse;
  globalThis.setInterval = refuse;
  globalThis.requestAnimationFrame = refuse;
  try {
    const h = host();
    const g = createGovernor(h);
    const c = clock(g);
    c.idle(30);
    let ms = 70;
    c.frames(LEAD, ms);
    while (g.level() < 6) {
      until(g, c, ms);
      ms -= 5;
    }
    while (g.level() > 0) cheapUntil(g, c, 600_000);
    assert.equal(h.lowering, null);
  } finally {
    Object.assign(globalThis, saved);
  }
  assert.deepEqual(Object.keys(createGovernor(host())).sort(), ['frame', 'level', 'period', 'reset']);
});
