// engine/settings/probe.test.mjs
// The short frame-time probe that picks the start preset: on the loaded scene, only on a visible page, never over a
// manual choice.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createQualityControl } from './control.ts';
import { createProbe } from './probe.ts';
import { PRESETS, PROBE_FRAMES, PROBE_HOPELESS_RUN, PROBE_HOPELESS_SKIP, PROBE_WARMUP, STORAGE_KEY } from './quality.ts';

function memory() {
  const data = new Map();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => (v === null ? data.delete(k) : data.set(k, v)) };
}

/** A page: frames by hand, timers by hand, visibility by hand. `cost(settings)` is the frame time a preset gives. */
function page({ visible = true, weak = false, software = false, reducedMotion = false, stored = null, cost = () => 10, period = null } = {}) {
  const kv = memory();
  if (stored) kv.set(STORAGE_KEY, JSON.stringify(stored));
  const control = createQualityControl(kv, { weak: weak || software, reducedMotion, software });
  const hooks = new Set();
  const vis = new Set();
  const timers = [];
  let now = 0;
  let shown = visible;
  let forced = 0;
  const host = {
    visible: () => shown,
    onVisibility(fn) {
      vis.add(fn);
      return () => vis.delete(fn);
    },
    addFrame(h) {
      hooks.add(h);
      return () => hooks.delete(h);
    },
    now: () => now,
    setTimeout(fn, ms) {
      const t = { at: now + ms, fn, live: true };
      timers.push(t);
      return t;
    },
    clearTimeout(t) {
      if (t) t.live = false;
    },
    ...(period === null ? {} : { period: () => period }),
  };
  const probe = createProbe(host, control);
  const run = (ms) => {
    const end = now + ms;
    while (now < end) {
      const step = cost(control.get());
      now += step;
      for (const t of timers) if (t.live && t.at <= now) {
        t.live = false;
        t.fn();
      }
      if (!shown) continue;
      for (const h of [...hooks]) if (h.tick(step / 1000, now)) forced++;
    }
  };
  const advance = (ms) => {
    // time passes without frames (a page whose frames stopped)
    now += ms;
    for (const t of timers) if (t.live && t.at <= now) {
      t.live = false;
      t.fn();
    }
  };
  return {
    kv, control, probe, run, advance, hooks,
    forced: () => forced,
    show(v) {
      shown = v;
      for (const fn of [...vis]) fn();
    },
  };
}

const SLOW = 40;
const FAST = 10;
const MID = 21;

test('a strong device keeps high after one measurement and remembers it; the probe forces frames only while it runs', () => {
  const p = page({ cost: () => FAST });
  p.probe.start(500);
  assert.equal(p.probe.running(), true);
  p.run(400);
  assert.equal(p.forced(), 0, 'nothing forced before the scene settles');
  p.run(2000);
  assert.equal(p.probe.running(), false);
  assert.deepEqual(p.control.get(), PRESETS.high);
  assert.deepEqual(JSON.parse(p.kv.data.get(STORAGE_KEY)), { v: 1, mode: 'auto', preset: 'high' });
  assert.ok(p.forced() >= PROBE_WARMUP + PROBE_FRAMES && p.forced() <= PROBE_WARMUP + PROBE_FRAMES + 2, String(p.forced()));
  assert.equal(p.hooks.size, 0, 'its frame hook is gone');
});

test('a slow device steps down to the preset it can draw', () => {
  const p = page({ cost: (s) => (s.shadows === 'all' ? SLOW : s.shadows === 'large' ? SLOW : MID) });
  p.probe.start(0);
  p.run(20_000);
  assert.equal(p.probe.running(), false);
  assert.deepEqual(p.control.get(), PRESETS.low);
  assert.equal(JSON.parse(p.kv.data.get(STORAGE_KEY)).preset, 'low');
});

test('a weak first guess climbs while frames are cheap and comes back when the step is too much', () => {
  const p = page({ weak: true, cost: (s) => (s.shadows === 'all' ? SLOW : FAST) });
  assert.deepEqual(p.control.get(), PRESETS.low);
  p.probe.start(0);
  p.run(20_000);
  assert.deepEqual(p.control.get(), PRESETS.medium);
});

test('the last probe is the next first guess', () => {
  const p = page({ stored: { mode: 'auto', preset: 'medium' }, cost: () => MID });
  assert.deepEqual(p.control.get(), PRESETS.medium);
  p.probe.start(0);
  p.run(5_000);
  assert.deepEqual(p.control.get(), PRESETS.medium);
});

test('a manual choice is never probed, and a choice made while the probe runs stops it', () => {
  const p = page({ stored: { mode: 'manual', settings: PRESETS.low }, cost: () => FAST });
  p.probe.start(0);
  assert.equal(p.probe.running(), false);
  p.run(3000);
  assert.equal(p.forced(), 0);
  assert.deepEqual(p.control.get(), PRESETS.low);

  const q = page({ cost: () => SLOW });
  q.probe.start(0);
  q.run(300);
  q.control.choose('high');
  q.run(5000);
  assert.equal(q.probe.running(), false);
  assert.deepEqual(q.control.get(), PRESETS.high, 'the choice stands');
  assert.equal(q.hooks.size, 0);
});

test('a hidden page is not measured: the probe waits until the page is shown', () => {
  const p = page({ visible: false, cost: () => SLOW });
  p.probe.start(200);
  p.run(5000);
  assert.deepEqual(p.control.get(), PRESETS.high, 'nothing measured while hidden');
  assert.equal(p.forced(), 0);
  p.show(true);
  p.run(20_000);
  assert.deepEqual(p.control.get(), PRESETS.minimal);
});

test('a page hidden in the middle puts the first guess back and measures again once shown', () => {
  const p = page({ cost: (s) => (s.shadows === 'all' ? SLOW : FAST) });
  p.probe.start(0);
  p.run(2500);
  assert.deepEqual(p.control.get(), PRESETS.medium, 'trying medium');
  p.show(false);
  assert.deepEqual(p.control.get(), PRESETS.high, 'back to the first guess');
  assert.equal(p.kv.data.size, 0, 'nothing kept');
  assert.equal(p.hooks.size, 0);
  p.show(true);
  p.run(20_000);
  assert.deepEqual(p.control.get(), PRESETS.medium);
  assert.equal(JSON.parse(p.kv.data.get(STORAGE_KEY)).preset, 'medium');
});

test('frames that stop arriving end the probe on the first guess, until the page is shown again', () => {
  const p = page({ cost: () => SLOW });
  p.probe.start(0);
  p.run(500);
  p.advance(5000);
  assert.equal(p.probe.running(), false);
  assert.deepEqual(p.control.get(), PRESETS.high);
  assert.equal(p.hooks.size, 0);
  p.show(false);
  p.show(true);
  assert.equal(p.probe.running(), true);
});

test('«автоматически» runs the probe again', () => {
  const p = page({ cost: () => MID });
  p.control.choose('low');
  p.control.auto();
  assert.equal(p.probe.running(), true);
  p.run(10_000);
  assert.equal(p.probe.running(), false);
  assert.equal(p.control.info().mode, 'auto');
});

test('stop() leaves the page as the first guess and listens to nothing', () => {
  const p = page({ cost: (s) => (s.shadows === 'all' ? SLOW : FAST) });
  p.probe.start(0);
  p.run(1500);
  p.probe.stop();
  assert.deepEqual(p.control.get(), PRESETS.high);
  assert.equal(p.hooks.size, 0);
  p.show(false);
  p.show(true);
  assert.equal(p.probe.running(), false);
});

test('under reduced motion the probe runs and keeps its result, on an ordinary and on a weak device', () => {
  // an ordinary device that cannot draw high: steps down to medium
  const p = page({ reducedMotion: true, cost: (s) => (s.shadows === 'all' ? SLOW : MID) });
  p.probe.start(0);
  assert.equal(p.probe.running(), true);
  p.run(20_000);
  assert.equal(p.probe.running(), false);
  assert.deepEqual(p.control.get(), { ...PRESETS.medium, decor: false });
  assert.deepEqual(JSON.parse(p.kv.data.get(STORAGE_KEY)), { v: 1, mode: 'auto', preset: 'medium' });
  // a weak first guess on fast frames climbs all the way and stays there
  const w = page({ weak: true, reducedMotion: true, cost: () => FAST });
  w.probe.start(0);
  w.run(20_000);
  assert.equal(w.probe.running(), false);
  assert.deepEqual(w.control.get(), { ...PRESETS.high, decor: false });
  assert.equal(JSON.parse(w.kv.data.get(STORAGE_KEY)).preset, 'high');
  assert.equal(w.control.info().preset, 'high');
});

test('the gate opens once the page has started and every hold is released', async () => {
  const { createProbeGate } = await import('./probe.ts');
  let opened = 0;
  const gate = createProbeGate(() => opened++);
  const table = gate.hold();
  const other = gate.hold();
  gate.ready();
  assert.equal(opened, 0, 'the table has no snapshot yet');
  table();
  table();
  assert.equal(opened, 0, 'a release counts once');
  other();
  assert.equal(opened, 1);
  gate.hold()();
  gate.ready();
  assert.equal(opened, 1, 'once only');

  let bare = 0;
  const empty = createProbeGate(() => bare++);
  empty.ready();
  assert.equal(bare, 1, 'a page that holds nothing opens at once');
  const early = createProbeGate(() => bare++);
  early.hold()();
  assert.equal(bare, 1, 'not before the page has started');
  early.ready();
  assert.equal(bare, 2);
});

test('on a 50 Hz display a weak guess climbs on 20 ms frames; on a 30 Hz cap high stays at 33 ms', () => {
  const hz50 = page({ weak: true, period: 20, cost: () => 20 });
  hz50.probe.start(0);
  hz50.run(20_000);
  assert.deepEqual(hz50.control.get(), PRESETS.high, '20 ms keeps up with 50 Hz');
  const cap = page({ period: 1000 / 30, cost: () => 1000 / 30 });
  cap.probe.start(0);
  cap.run(20_000);
  assert.deepEqual(cap.control.get(), PRESETS.high, 'the cap is the display, not the scene');
  // without a period (60 Hz assumed) the same 33 ms frames step down
  const plain = page({ cost: () => 1000 / 30 });
  plain.probe.start(0);
  plain.run(20_000);
  assert.deepEqual(plain.control.get(), PRESETS.minimal);
});

test('hopeless frames end a preset after a few frames and go straight to the lowest preset', () => {
  // a browser without the video card at 2 frames a second until «Минимальное», which keeps up
  const p = page({ cost: (s) => (s.shading === 'simple' ? FAST : 430) });
  const tried = [];
  p.control.onChange((_s, info) => tried.push(info.preset));
  p.probe.start(0);
  // the run on high: the skipped frames, the run, and the frame that applied it
  p.run(430 * (PROBE_HOPELESS_SKIP + PROBE_HOPELESS_RUN + 1));
  assert.deepEqual(p.control.get(), PRESETS.minimal, 'high given up after a handful of frames');
  p.run(20_000);
  assert.equal(p.probe.running(), false);
  // minimal was cheap, so low got its try: hopeless again, back to minimal at once
  assert.deepEqual(tried, ['minimal', 'low', 'minimal']);
  assert.deepEqual(p.control.get(), PRESETS.minimal);
  assert.equal(JSON.parse(p.kv.data.get(STORAGE_KEY)).preset, 'minimal');
});

test('slow frames that are not hopeless are measured in full, as before', () => {
  const p = page({ cost: (s) => (s.shadows === 'all' ? 90 : FAST) });
  p.probe.start(0);
  p.run(90 * (PROBE_WARMUP + 5));
  assert.deepEqual(p.control.get(), PRESETS.high, 'still measuring high');
  p.run(20_000);
  assert.deepEqual(p.control.get(), PRESETS.medium);
});

test('without the video card the page starts on the lowest preset and climbs only while frames are cheap', () => {
  const p = page({ software: true, stored: { mode: 'auto', preset: 'high' }, cost: (s) => (s.shading === 'simple' ? MID : 200) });
  assert.deepEqual(p.control.get(), PRESETS.minimal, 'a kept result from before is no start here');
  p.probe.start(0);
  p.run(20_000);
  assert.deepEqual(p.control.get(), PRESETS.minimal);
  assert.ok(p.forced() <= PROBE_WARMUP + PROBE_FRAMES + 2, 'one measurement: middling frames do not climb');
});
