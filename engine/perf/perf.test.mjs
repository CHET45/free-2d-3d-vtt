// The measuring harness of `window.__perf`: the statistics of frame times, the camera paths, the step runner on a
// fake clock and a fake render loop that draws only when asked (as the page's loop does), and the Markdown report.

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { summarize, percentile } = await import('./stats.ts');
const { overviewView, orbitViews, walkViews } = await import('./paths.ts');
const { createPerf, standardScript } = await import('./runner.ts');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

// ── Statistics ──────────────────────────────────────────────────────────────

test('summarize gives mean, nearest-rank p95 and max of the frame times', () => {
  const times = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
  const s = summarize(times);
  assert.equal(s.frames, 100);
  near(s.mean, 50.5);
  assert.equal(s.p95, 95);
  assert.equal(s.max, 100);
});

test('summarize of one slow frame among twenty: p95 catches it only when it is in the top five percent', () => {
  const times = [...Array(19).fill(16), 50];
  const s = summarize(times);
  near(s.mean, (19 * 16 + 50) / 20);
  assert.equal(s.p95, 16);
  assert.equal(s.max, 50);
  assert.equal(summarize([...Array(9).fill(16), 50]).p95, 50);
});

test('summarize of nothing is zeros, not NaN', () => {
  assert.deepEqual(summarize([]), { frames: 0, mean: 0, p95: 0, max: 0 });
});

test('percentile does not reorder its input and clamps q', () => {
  const input = [5, 1, 3];
  assert.equal(percentile(input, 0.5), 3);
  assert.equal(percentile(input, 1), 5);
  assert.equal(percentile(input, 0), 1);
  assert.equal(percentile(input, 7), 5);
  assert.deepEqual(input, [5, 1, 3]);
});

// ── Camera paths ────────────────────────────────────────────────────────────

test('the overview looks at the centre of the box from far enough to hold it all', () => {
  const box = { min: [-10, 0, -10], max: [10, 4, 10] };
  const v = overviewView(box, 40, 16 / 9);
  assert.deepEqual(v.target, [0, 2, 0]);
  const d = Math.hypot(v.position[0] - 0, v.position[1] - 2, v.position[2] - 0);
  const radius = Math.hypot(20, 4, 20) / 2;
  assert.ok(d * Math.sin((40 / 2) * Math.PI / 180) >= radius - 1e-9, 'the bounding sphere fits the vertical field');
  assert.ok(v.position[1] > 2, 'from above');
});

test('the overview of a tall narrow window fits the horizontal field', () => {
  const box = { min: [-10, 0, -10], max: [10, 4, 10] };
  const wide = overviewView(box, 40, 2);
  const tall = overviewView(box, 40, 0.5);
  const dist = (v) => Math.hypot(...v.position.map((p, i) => p - v.target[i]));
  assert.ok(dist(tall) > dist(wide));
});

test('an orbit turns round the target at a constant distance and comes back to the start', () => {
  const start = { position: [10, 5, 0], target: [0, 1, 0] };
  const views = orbitViews(start, 8, 1);
  assert.equal(views.length, 8);
  for (const v of views) {
    assert.deepEqual(v.target, [0, 1, 0]);
    near(Math.hypot(v.position[0], v.position[2]), 10);
    near(v.position[1], 5);
  }
  // the eighth frame is one step short of the full turn, so the loop closes on the next frame
  const last = views[7].position;
  near(Math.atan2(last[2], last[0]), -(Math.PI * 2) / 8 * 7 + Math.PI * 2, 1e-9);
});

test('a walk goes along the polyline by length, at eye height over the ground, looking ahead and a little down', () => {
  const points = [[0, 0, 0], [10, 0, 0], [10, 0, 10]];
  const ground = () => 0;
  const views = walkViews(points, 5, { eye: 1.6, ground });
  assert.equal(views.length, 5);
  assert.deepEqual(views[0].position.map((x) => +x.toFixed(6)), [0, 1.6, 0]);
  assert.deepEqual(views[2].position.map((x) => +x.toFixed(6)), [10, 1.6, 0]);
  assert.deepEqual(views[4].position.map((x) => +x.toFixed(6)), [10, 1.6, 10]);
  // ahead along the path, lower than the eye, far enough for the orbit controls' least distance
  const v = views[1];
  assert.ok(v.target[0] > v.position[0]);
  assert.ok(v.target[1] < v.position[1]);
  assert.ok(Math.hypot(...v.target.map((t, i) => t - v.position[i])) > 2.2);
  // at the end it keeps looking the way the last segment goes
  assert.ok(views[4].target[2] > 10);
});

test('a walk takes the ground under each frame, and the point itself where there is none', () => {
  const points = [[0, 5, 0], [4, 5, 0]];
  const views = walkViews(points, 3, { eye: 1.6, ground: (p) => (p[0] < 1 ? null : 2) });
  near(views[0].position[1], 6.6);
  near(views[2].position[1], 3.6);
});

// ── The runner on a fake page ───────────────────────────────────────────────

/**
 * A page in miniature: animation frames on a fake clock, a render loop that draws only when forced or while
 * `busy` (an active effect), timeouts on the same clock.
 */
function fakePage(o = {}) {
  let now = 0;
  let queue = [];
  let timers = [];
  let forced = false;
  const page = {
    visibility: o.visibility ?? 'visible',
    frameMs: o.frameMs ?? 16,
    /** Extra milliseconds of the next frames, one entry per frame. */
    slow: [],
    busy: false,
    /** The renderer draws nothing (a lost context, a hook that throws every frame) while frames still run. */
    broken: false,
    listeners: new Set(),
    raf: o.raf ?? true,
    drawn: 0,
    calls: 0,
    triangles: 0,
    view: { position: [10, 5, 0], target: [0, 1, 0] },
    views: [],
    toggles: { quality: true, motion: true },
    grabbed: [],
    released: 0,
    abilities: [],
    stopped: 0,
  };
  const host = {
    visibility: () => page.visibility,
    onVisibility: (cb) => {
      page.listeners.add(cb);
      return () => page.listeners.delete(cb);
    },
    frame: (cb) => { queue.push(cb); },
    timeout: (ms, cb) => {
      const t = { at: now + ms, cb, live: true };
      timers.push(t);
      return () => { t.live = false; };
    },
    info: () => ({ calls: page.calls, triangles: page.triangles, frames: page.drawn }),
    force: () => { forced = true; },
    getView: () => structuredClone(page.view),
    setView: (v) => { page.view = structuredClone(v); page.views.push(page.view); },
    box: () => ({ min: [-10, 0, -10], max: [10, 4, 10] }),
    fov: () => 40,
    aspect: () => 1.6,
    ground: () => 0,
    walkPoints: () => [[0, 0, 0], [6, 0, 0]],
    toggle: (id, on) => {
      if (!(id in page.toggles)) return undefined;
      const prev = page.toggles[id];
      page.toggles[id] = on;
      return prev;
    },
    toggles: () => ({ ...page.toggles }),
    ability: async (a) => { page.abilities.push(a); page.busy = true; return { duration: a.id === 'long' ? 2 : 0.5 }; },
    stopAbility: () => { page.stopped++; page.busy = false; },
    grab: (id) => {
      if (id !== 'crate') return null;
      return {
        move: (offset) => page.grabbed.push(offset),
        release: () => { page.released++; },
      };
    },
    meta: () => ({ scene: 'Пример', width: 1600, height: 900, dpr: 1, gpu: 'Fake GPU' }),
  };
  /** One display refresh: the frame callbacks, then the loop's draw. */
  function tick() {
    now += page.frameMs + (page.slow.shift() ?? 0);
    for (const t of timers) if (t.live && t.at <= now) { t.live = false; t.cb(); }
    timers = timers.filter((t) => t.live);
    if (!page.raf || page.visibility === 'hidden') return;
    const run = queue;
    queue = [];
    for (const cb of run) cb(now);
    if ((forced || page.busy) && !page.broken) {
      page.drawn++;
      page.calls = 40 + (page.busy ? 10 : 0);
      page.triangles = 100_000;
    }
    forced = false;
  }
  /** Runs the clock until the promise settles. */
  async function drive(promise, limit = 100_000) {
    let done = false;
    promise.then(() => (done = true), () => (done = true));
    for (let i = 0; i < limit && !done; i++) {
      await new Promise((r) => setImmediate(r));
      if (!done) tick();
    }
    return promise;
  }
  /** Hides or shows the page and tells the listeners, as the browser does. */
  function setVisibility(v) {
    page.visibility = v;
    for (const cb of [...page.listeners]) cb();
  }
  return { page, host, drive, tick, setVisibility, get now() { return now; } };
}

test('a hidden page is refused at once: an error with the visibility, no frame asked, nothing in the report', async () => {
  const f = fakePage({ visibility: 'hidden' });
  const perf = createPerf(f.host);
  const r = await f.drive(perf.run([{ do: 'hold', frames: 10 }]));
  assert.equal(r.ok, false);
  assert.equal(r.visibility, 'hidden');
  assert.match(r.error, /hidden/);
  assert.equal(f.page.drawn, 0);
  assert.equal(perf.runs().length, 0);
});

test('hold still: every frame is forced, the times are the frame intervals, the idle rate shows render on demand', async () => {
  const f = fakePage();
  const perf = createPerf(f.host);
  f.page.slow.push(0, 0, 0, 0, 30); // the fifth interval is slow
  const r = await f.drive(perf.run([{ do: 'hold', frames: 20, idle: 500, settle: 100 }]));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.visibility, 'visible');
  const s = r.steps[0];
  assert.equal(s.name, 'hold');
  assert.equal(s.frames, 20);
  assert.equal(s.max, 46);
  assert.equal(s.p95, 16);
  near(s.mean, (19 * 16 + 46) / 20);
  assert.equal(s.calls, 40);
  assert.equal(s.triangles, 100_000);
  assert.equal(s.idleFps, 0, 'nothing is drawn while nothing changes');
  assert.ok(f.page.drawn >= 20);
  assert.equal(s.drawn, 20, 'every forced frame was drawn');
});

test('an active effect keeps the loop drawing after the step: the idle rate says so', async () => {
  const f = fakePage();
  const perf = createPerf(f.host);
  f.page.busy = true;
  const r = await f.drive(perf.run([{ do: 'hold', frames: 5, idle: 1000, settle: 0 }]));
  assert.equal(r.ok, true, r.error);
  assert.ok(r.steps[0].idleFps > 55 && r.steps[0].idleFps < 70, `idle ${r.steps[0].idleFps}`);
});

test('idle 0 skips the idle window and reports null', async () => {
  const f = fakePage();
  const r = await f.drive(createPerf(f.host).run([{ do: 'hold', frames: 3, idle: 0 }]));
  assert.equal(r.steps[0].idleFps, null);
});

test('a page hidden in the middle of a step stops the run with an error', async () => {
  const f = fakePage();
  const perf = createPerf(f.host);
  const p = perf.run([{ do: 'hold', frames: 50, idle: 0 }]);
  for (let i = 0; i < 5; i++) { await new Promise((r) => setImmediate(r)); f.tick(); }
  f.page.visibility = 'hidden';
  const r = await f.drive(p);
  assert.equal(r.ok, false);
  assert.equal(r.visibility, 'hidden');
  assert.match(r.error, /hidden/);
  assert.equal(perf.runs().length, 0);
});

test('a visible page whose animation frames never come is refused after the watchdog', async () => {
  const f = fakePage({ raf: false });
  const r = await f.drive(createPerf(f.host).run([{ do: 'hold', frames: 5, idle: 0 }]));
  assert.equal(r.ok, false);
  assert.match(r.error, /requestAnimationFrame/);
});

test('camera paths set one view per frame and the run puts the camera back where it was', async () => {
  const f = fakePage();
  const start = structuredClone(f.page.view);
  const r = await f.drive(createPerf(f.host).run([
    { do: 'overview', frames: 6, idle: 0 },
    { do: 'orbit', frames: 8, idle: 0 },
    { do: 'walk', frames: 4, idle: 0 },
  ]));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps.map((s) => s.name), ['overview', 'orbit', 'walk']);
  assert.deepEqual(r.steps.map((s) => s.frames), [6, 8, 4]);
  // overview: 6 identical views; orbit: 8; walk: 4; then the camera put back
  assert.equal(f.page.views.length, 6 + 8 + 4 + 1);
  assert.deepEqual(f.page.view, start);
  const walk = f.page.views.slice(14, 18);
  near(walk[0].position[1], 1.6);
  near(walk[3].position[0], 6);
});

test('a walk along given points uses them, and a step name overrides the kind', async () => {
  const f = fakePage();
  const r = await f.drive(createPerf(f.host).run([
    { do: 'walk', name: 'corridor', points: [[0, 0, 0], [0, 0, 8]], frames: 3, eye: 2, idle: 0 },
  ]));
  assert.equal(r.steps[0].name, 'corridor');
  near(f.page.views[2].position[2], 8);
  near(f.page.views[2].position[1], 2);
});

test('a toggle is not measured, shows in the settings of the steps after it, and is put back after the run', async () => {
  const f = fakePage();
  const r = await f.drive(createPerf(f.host).run([
    { do: 'hold', frames: 2, idle: 0 },
    { do: 'toggle', id: 'quality', on: false },
    { do: 'hold', name: 'hold low', frames: 2, idle: 0 },
  ]));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.steps.length, 2);
  assert.equal(r.steps[0].settings, '');
  assert.equal(r.steps[1].settings, 'quality=off');
  assert.equal(f.page.toggles.quality, true);
});

test('an unknown toggle or step kind stops the run with an error naming the step', async () => {
  const f = fakePage();
  const perf = createPerf(f.host);
  const a = await f.drive(perf.run([{ do: 'toggle', id: 'nope', on: true }]));
  assert.equal(a.ok, false);
  assert.match(a.error, /step 1.*nope/);
  const b = await f.drive(perf.run([{ do: 'hold', frames: 1, idle: 0 }, { do: 'dance' }]));
  assert.equal(b.ok, false);
  assert.match(b.error, /step 2.*dance/);
  assert.equal(b.steps.length, 1, 'what was measured before stays in the answer');
  assert.equal(perf.runs().length, 0);
});

test('an ability plays through the host, is measured for its duration and stopped afterwards', async () => {
  const f = fakePage();
  const r = await f.drive(createPerf(f.host).run([{ do: 'ability', id: 'long', at: 'tok_1', targets: ['tok_2'], settle: 0, idle: 200 }]));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(f.page.abilities, [{ id: 'long', at: 'tok_1', targets: ['tok_2'] }]);
  const s = r.steps[0];
  assert.equal(s.name, 'ability long');
  // two seconds at 16 ms a frame
  assert.ok(s.frames >= 124 && s.frames <= 126, `frames ${s.frames}`);
  assert.equal(s.calls, 50);
  assert.equal(f.page.stopped, 1);
  assert.equal(s.idleFps, 0, 'stopped before the idle window');
});

test('an ability step may fix its own length in seconds', async () => {
  const f = fakePage();
  const r = await f.drive(createPerf(f.host).run([{ do: 'ability', id: 'long', seconds: 0.32, idle: 0 }]));
  assert.ok(r.steps[0].frames >= 19 && r.steps[0].frames <= 21);
});

test('moving an object shifts it every frame and lets it go after the step', async () => {
  const f = fakePage();
  const r = await f.drive(createPerf(f.host).run([{ do: 'move', id: 'crate', frames: 10, distance: 2, idle: 0 }]));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.steps[0].name, 'move crate');
  assert.equal(f.page.grabbed.length, 10);
  assert.ok(f.page.grabbed.some(([x]) => Math.abs(x) > 1.5));
  assert.equal(f.page.released, 1);
  const missing = await f.drive(createPerf(f.host).run([{ do: 'move', id: 'ghost', frames: 2 }]));
  assert.equal(missing.ok, false);
  assert.match(missing.error, /ghost/);
});

test('a failing step still puts back the camera, the toggles, the ability and the object', async () => {
  const f = fakePage();
  const start = structuredClone(f.page.view);
  const p = createPerf(f.host).run([
    { do: 'toggle', id: 'motion', on: false },
    { do: 'orbit', frames: 4, idle: 0 },
    { do: 'move', id: 'crate', frames: 30, idle: 0 },
  ]);
  for (let i = 0; i < 12; i++) { await new Promise((r) => setImmediate(r)); f.tick(); }
  f.page.visibility = 'hidden';
  const r = await f.drive(p);
  assert.equal(r.ok, false);
  assert.deepEqual(f.page.view, start);
  assert.equal(f.page.toggles.motion, true);
  assert.equal(f.page.released, 1);
});

test('the report is a Markdown table of every finished run, with the page and its settings above it', async () => {
  const f = fakePage();
  const perf = createPerf(f.host);
  await f.drive(perf.run([{ do: 'hold', frames: 4, idle: 0 }, { do: 'orbit', frames: 4, idle: 0 }]));
  await f.drive(perf.run([{ do: 'hold', name: 'again', frames: 2, idle: 0 }]));
  const md = perf.report();
  assert.match(md, /Пример/);
  assert.match(md, /1600 × 900/);
  assert.match(md, /Fake GPU/);
  assert.match(md, /quality=on/);
  assert.match(md, /\| Step \| Frames \| Mean ms \| p95 ms \| Max ms \| FPS \| Drawn \| Draw calls \| Triangles \| Idle frames\/s \| Settings \|/);
  assert.match(md, /\| hold \| 4 \| 16\.00 \| 16\.00 \| 16\.00 \| 62\.5 \| 4 \| 40 \| 100000 \| — \|  \|/);
  assert.match(md, /\| again \|/);
  assert.equal(md.match(/\| Step \|/g).length, 2, 'one table per run');
  perf.clear();
  assert.equal(perf.runs().length, 0);
  assert.match(perf.report(), /no runs/);
});

test('two runs at once: the second is refused instead of mixing frames', async () => {
  const f = fakePage();
  const perf = createPerf(f.host);
  const a = perf.run([{ do: 'hold', frames: 5, idle: 0 }]);
  const b = await perf.run([{ do: 'hold', frames: 5, idle: 0 }]);
  assert.equal(b.ok, false);
  assert.match(b.error, /already running/);
  assert.equal((await f.drive(a)).ok, true);
});

test('the standard script: overview, orbit, walk, hold, then a moving object and an ability when named', () => {
  assert.deepEqual(standardScript().map((s) => s.do), ['overview', 'orbit', 'walk', 'hold']);
  const full = standardScript({ object: 'crate', ability: 'zap', at: 'tok_1', frames: 100 });
  assert.deepEqual(full.map((s) => s.do), ['overview', 'orbit', 'walk', 'hold', 'move', 'ability']);
  assert.equal(full[1].frames, 100);
  assert.equal(full[5].at, 'tok_1');
});

test('run without a script runs the standard one', async () => {
  const f = fakePage();
  const perf = createPerf(f.host, { frames: 4, idle: 0 });
  const r = await f.drive(perf.run());
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps.map((s) => s.name), ['overview', 'orbit', 'walk', 'hold']);
});

// ── Fix round 1 ─────────────────────────────────────────────────────────────

test('a page whose renderer stops drawing while frames still run is refused: the forced frames must be drawn', async () => {
  const f = fakePage();
  f.page.broken = true;
  const perf = createPerf(f.host);
  const r = await f.drive(perf.run([{ do: 'hold', frames: 30, idle: 0 }]));
  assert.equal(r.ok, false);
  assert.match(r.error, /step 1 \(hold\): the page drew 0 of 30 forced frames/);
  assert.equal(perf.runs().length, 0);
});

test('a renderer that stops in the middle of a step is caught too', async () => {
  const f = fakePage();
  const p = createPerf(f.host).run([{ do: 'orbit', frames: 40, idle: 0 }]);
  for (let i = 0; i < 20; i++) { await new Promise((r) => setImmediate(r)); f.tick(); }
  f.page.broken = true;
  const r = await f.drive(p);
  assert.equal(r.ok, false);
  assert.match(r.error, /drew (19|20) of 40 forced frames/);
});

test('a page hidden and shown again inside the watchdog second is caught by visibilitychange', async () => {
  const f = fakePage();
  const perf = createPerf(f.host);
  const p = perf.run([{ do: 'hold', frames: 60, idle: 0 }]);
  for (let i = 0; i < 5; i++) { await new Promise((r) => setImmediate(r)); f.tick(); }
  f.setVisibility('hidden');
  for (let i = 0; i < 10; i++) { await new Promise((r) => setImmediate(r)); f.tick(); } // 160 ms, under the watchdog
  f.setVisibility('visible');
  const r = await f.drive(p);
  assert.equal(r.ok, false);
  assert.match(r.error, /hidden during the run/);
  assert.equal(r.visibility, 'visible');
  assert.equal(perf.runs().length, 0);
  assert.equal(f.page.listeners.size, 0, 'the listener is taken off after the run');
});

test('a flicker before the first frame of the run still fails the step', async () => {
  const f = fakePage();
  const p = createPerf(f.host).run([{ do: 'hold', frames: 3, idle: 0 }, { do: 'hold', frames: 3, idle: 0 }]);
  f.setVisibility('hidden');
  f.setVisibility('visible');
  const r = await f.drive(p);
  assert.equal(r.ok, false);
  assert.match(r.error, /step 1 .*hidden during the run/);
});

test('a successful run leaves no visibility listener behind', async () => {
  const f = fakePage();
  const r = await f.drive(createPerf(f.host).run([{ do: 'hold', frames: 3, idle: 0 }]));
  assert.equal(r.ok, true, r.error);
  assert.equal(f.page.listeners.size, 0);
});

test('an ability interrupted by a failure is still stopped and cleared', async () => {
  const f = fakePage();
  const p = createPerf(f.host).run([{ do: 'ability', id: 'long', idle: 0 }]);
  for (let i = 0; i < 10; i++) { await new Promise((r) => setImmediate(r)); f.tick(); }
  f.setVisibility('hidden');
  const r = await f.drive(p);
  assert.equal(r.ok, false);
  assert.equal(f.page.stopped, 1);
  assert.equal(f.page.busy, false);
});

test('a preset step draws the following steps at a graphics preset, shows it in the settings and is put back', async () => {
  const f = fakePage();
  const set = [];
  f.host.preset = (id) => {
    if (id !== null && !['low', 'medium', 'high'].includes(id)) return false;
    set.push(id);
    return true;
  };
  const r = await f.drive(createPerf(f.host).run([
    { do: 'preset', id: 'low' },
    { do: 'toggle', id: 'motion', on: false },
    { do: 'hold', frames: 2, idle: 0 },
    { do: 'preset', id: 'high' },
    { do: 'hold', name: 'hold high', frames: 2, idle: 0 },
  ]));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.steps[0].settings, 'preset=low, motion=off');
  assert.equal(r.steps[1].settings, 'preset=high, motion=off');
  assert.deepEqual(set, ['low', 'high', null], 'the preview is taken away after the run');
  assert.equal(f.page.toggles.motion, true);
});

test('an unknown preset, or a page without presets, stops the run naming the step', async () => {
  const f = fakePage();
  const a = await f.drive(createPerf(f.host).run([{ do: 'preset', id: 'low' }]));
  assert.equal(a.ok, false);
  assert.match(a.error, /step 1 \(preset\).*no graphics presets/);
  f.host.preset = (id) => id === null || id === 'low';
  const b = await f.drive(createPerf(f.host).run([{ do: 'preset', id: 'ultra' }]));
  assert.equal(b.ok, false);
  assert.match(b.error, /unknown preset "ultra"; known: low, medium, high/);
});
