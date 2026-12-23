// engine/settings/govern-page.test.mjs
// The governor on a page: bound to the real graphics settings and fed by the real render loop. It measures only
// frames the loop drew, never wakes an idle loop, waits for the page to start and for the probe, steps aside for a
// script's settings and the player's switch, and a step of shadows costs one shadow pass, not one per frame.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLoop } from '../loop.ts';
import { createQualityControl } from './control.ts';
import { GOV_BURST_SKIP, GOV_SETTLE, GOV_WINDOW, governQuality } from './governor.ts';
import { PRESETS } from './quality.ts';

function memory() {
  const data = new Map();
  return { data, get: (k) => (data.has(k) ? data.get(k) : null), set: (k, v) => (v === null ? data.delete(k) : data.set(k, v)) };
}

/** A page: the settings, the loop, and the governor fed from each animation frame, as app.ts does. */
function page(o = {}) {
  const quality = createQualityControl(memory(), { weak: false, reducedMotion: false });
  if (o.manual) quality.choose(o.manual);
  const s = { camera: false, draws: 0, shadows: 0, started: o.started ?? true, probing: false, allowed: true, frameMs: 40 };
  const loop = createLoop({
    camera: () => s.camera,
    actions: () => false,
    input: () => false,
    tickers: [],
    decor: () => quality.get().decor,
    prepare: () => ({ width: 800, height: 600 }),
    render: (shadows) => {
      s.draws++;
      if (shadows) s.shadows++;
    },
  });
  // app.ts: a change of the settings in force is applied and marks the scene (one frame, one shadow pass)
  quality.onChange(() => loop.markDirty());
  const governor = governQuality(quality, { started: () => s.started, probing: () => s.probing, allowed: () => s.allowed });
  let t = 0;
  let drew = false;
  // as in a browser on a 60 Hz display: the interval after a drawn frame is its cost, after an undrawn one a refresh
  const run = (n) => {
    const before = s.draws;
    for (let i = 0; i < n; i++) {
      const dt = drew ? s.frameMs : 1000 / 60;
      t += dt;
      drew = loop.frame(dt / 1000, t);
      governor.frame(t, drew);
    }
    return s.draws - before;
  };
  return { quality, loop, governor, s, run };
}

test('an idle page draws nothing with the governor on, and the governor changes nothing there', () => {
  const p = page();
  p.run(1);
  assert.equal(p.run(3600), 0, 'a minute idle: 0 frames');
  assert.equal(p.quality.lowered(), null);
});

test('slow frames while the camera moves lower the settings in force; the choice stays', () => {
  const p = page();
  p.run(1);
  p.s.camera = true;
  p.run(GOV_WINDOW + 1 + GOV_BURST_SKIP);
  assert.deepEqual(p.quality.lowered(), { scale: 0.85 });
  assert.deepEqual(p.quality.chosen(), PRESETS.high);
  assert.deepEqual(p.quality.info(), { mode: 'auto', preset: 'high', transient: false });
});

test('a step of shadows renders one shadow pass, then the camera-only frames reuse the cached map', () => {
  const p = page();
  p.run(1);
  p.s.camera = true;
  p.run(GOV_WINDOW + 1 + GOV_BURST_SKIP);
  p.run(GOV_SETTLE + GOV_WINDOW); // scale 0.7
  assert.equal(p.quality.get().shadows, 'all');
  const before = p.s.shadows;
  p.run(GOV_SETTLE + GOV_WINDOW); // shadows to «only large» on the last frame
  assert.equal(p.quality.get().shadows, 'large');
  p.run(GOV_SETTLE + 20);
  assert.equal(p.s.shadows - before, 1, 'one pass for the change, none for the camera frames around it');
});

test('nothing is lowered before the page has started, while the probe runs, under a script\'s settings or with the switch off', () => {
  for (const block of ['started', 'probing', 'transient', 'switch', 'allowed']) {
    const p = page({ started: block !== 'started' });
    if (block === 'probing') p.s.probing = true;
    if (block === 'transient') p.quality.preview('medium');
    if (block === 'switch') p.quality.setGovernor(false);
    if (block === 'allowed') p.s.allowed = false;
    p.s.camera = true;
    p.run(GOV_WINDOW * 6);
    assert.equal(p.quality.lowered(), null, block);
  }
});

test('the probe starting over a lowered page gives the choice back at once', () => {
  const p = page();
  p.s.camera = true;
  p.run(GOV_WINDOW + 2 + GOV_BURST_SKIP);
  assert.ok(p.quality.lowered());
  p.s.probing = true;
  p.quality.tryPreset('medium'); // what the probe does first
  p.run(1);
  assert.equal(p.quality.lowered(), null);
  assert.equal(p.governor.level(), 0);
});

test('a manual choice keeps its ceiling: the governor lowers under «Среднее», never toward «Высокое»', () => {
  const p = page({ manual: 'medium' });
  p.s.camera = true;
  p.run(GOV_WINDOW + 1 + GOV_BURST_SKIP);
  assert.deepEqual(p.quality.get(), { ...PRESETS.medium, scale: 0.7 });
  // cheap frames for a long time: back to «Среднее» and no further
  p.s.frameMs = 16.7;
  p.run(5000);
  assert.deepEqual(p.quality.get(), PRESETS.medium);
  assert.equal(p.quality.info().mode, 'manual');
});

test('the switch turned off and on while the page is idle starts the governor over from the first rung', () => {
  const p = page();
  p.s.camera = true;
  p.run(GOV_WINDOW + 2 + GOV_BURST_SKIP);
  assert.deepEqual(p.quality.lowered(), { scale: 0.85 });
  // idle: no frame is drawn between the two clicks
  p.s.camera = false;
  p.run(GOV_SETTLE + 30);
  p.quality.setGovernor(false);
  p.quality.setGovernor(true);
  p.run(1);
  assert.equal(p.governor.level(), 0, 'the lowering is gone, so is the level');
  p.s.camera = true;
  p.run(GOV_SETTLE + GOV_WINDOW + 1);
  assert.deepEqual(p.quality.lowered(), { scale: 0.85 }, 'the first rung again, not the second');
});
