// engine/settings/quality.test.mjs
// The pure part of the graphics settings: presets, storage, start settings, the probe's decision.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PRESETS, PRESET_IDS, LARGE_CASTER_M, NEAR_SCENERY_M, PROBE_SLOW_MS, PROBE_FAST_MS, PROBE_HOPELESS, PROBE_HOPELESS_RUN,
  PROBE_HOPELESS_SKIP,
  castsAt, decideProbe, deviceGuess, pageSwitches, densityCount, firstGuess, hopelessLine, hopelessRun, legacyQuality, median,
  parseStored, pixelRatio, presetOf, presetSettings, sameSettings, sceneryReach, serializeStored, startQuality, sunShadow,
} from './quality.ts';

test('four presets step down in every setting and every preset is known by its settings', () => {
  const [minimal, low, medium, high] = PRESET_IDS.map((id) => PRESETS[id]);
  assert.deepEqual(PRESET_IDS, ['minimal', 'low', 'medium', 'high']);
  assert.ok(minimal.scale < low.scale && low.scale < medium.scale && medium.scale < high.scale);
  assert.ok(minimal.particles < low.particles);
  assert.deepEqual([minimal.shadows, minimal.fx, minimal.decor, minimal.lights], ['off', 'low', false, false]);
  assert.deepEqual(PRESET_IDS.map((id) => PRESETS[id].shading), ['simple', 'full', 'full', 'full'], 'only «Минимальное» shades simply');
  assert.deepEqual([low.shadows, medium.shadows, high.shadows], ['off', 'large', 'all']);
  assert.ok(low.particles < medium.particles && medium.particles < high.particles);
  assert.equal(low.fx, 'low');
  assert.equal(high.fx, 'high');
  assert.equal(low.decor, false, 'decorative motion is off on low');
  assert.equal(high.lights, true);
  assert.equal(low.lights, false);
  for (const id of PRESET_IDS) assert.equal(presetOf({ ...PRESETS[id] }), id);
  assert.equal(presetOf({ ...PRESETS.high, particles: 0.5 }), 'custom');
});

test('presets carry nothing that changes what a player can see of the game', () => {
  // only drawing settings: no fog, sight, obstacle or object state member may ever sneak in
  for (const id of PRESET_IDS) assert.deepEqual(Object.keys(PRESETS[id]).sort(), ['decor', 'fx', 'lights', 'particles', 'scale', 'shading', 'shadows']);
});

test('the stored record survives a round trip; anything broken reads as nothing stored', () => {
  const manual = { mode: 'manual', settings: { ...PRESETS.medium, particles: 0.25 } };
  assert.deepEqual(parseStored(serializeStored(manual)), manual);
  assert.deepEqual(parseStored(serializeStored({ mode: 'auto', preset: 'medium' })), { mode: 'auto', preset: 'medium' });
  assert.deepEqual(parseStored(serializeStored({ mode: 'auto' })), { mode: 'auto' });
  assert.equal(parseStored(null), null);
  assert.equal(parseStored('{oops'), null);
  assert.equal(parseStored('42'), null);
  assert.equal(parseStored(JSON.stringify({ mode: 'manual', settings: { ...PRESETS.high, shadows: 'some' } })), null);
  assert.equal(parseStored(JSON.stringify({ mode: 'manual', settings: { ...PRESETS.high, scale: 3 } })), null);
  assert.equal(parseStored(JSON.stringify({ mode: 'manual' })), null);
  assert.deepEqual(parseStored(JSON.stringify({ mode: 'auto', preset: 'ultra' })), { mode: 'auto' });
  assert.deepEqual(parseStored(serializeStored({ mode: 'auto', preset: 'minimal' })), { mode: 'auto', preset: 'minimal' });
  const simple = { mode: 'manual', settings: { ...PRESETS.low, shading: 'simple' } };
  assert.deepEqual(parseStored(serializeStored(simple)), simple);
  assert.equal(parseStored(JSON.stringify({ mode: 'manual', settings: { ...PRESETS.high, shading: 'flat' } })), null);
});

test('a record kept before the shading setting existed still reads, as full shading', () => {
  const { shading: _, ...old } = PRESETS.medium;
  assert.deepEqual(parseStored(JSON.stringify({ v: 1, mode: 'manual', settings: old })), { mode: 'manual', settings: { ...PRESETS.medium } });
  const { shading: __, ...oldLow } = PRESETS.low;
  assert.equal(presetOf(parseStored(JSON.stringify({ v: 1, mode: 'manual', settings: oldLow })).settings), 'low');
});

test('a manual choice always wins at start; otherwise the last probe, then the device decides the first guess', () => {
  const settings = { ...PRESETS.low, decor: true };
  const device = { weak: false, reducedMotion: false };
  assert.deepEqual(startQuality({ mode: 'manual', settings }, { weak: true, reducedMotion: true }), { mode: 'manual', preset: null, settings });
  assert.deepEqual(startQuality({ mode: 'auto', preset: 'medium' }, device), { mode: 'auto', preset: 'medium', settings: { ...PRESETS.medium } });
  assert.equal(startQuality(null, { weak: true, reducedMotion: false }).preset, 'low');
  assert.equal(startQuality(null, device).preset, 'high');
  assert.equal(firstGuess({ mode: 'auto' }, true), 'low');
});

test('without the video card the first guess is the lowest preset, whatever the last probe kept; a manual choice still wins', () => {
  const software = { weak: true, reducedMotion: false, software: true };
  assert.equal(deviceGuess(software), 'minimal');
  assert.equal(deviceGuess({ weak: true }), 'low');
  assert.equal(deviceGuess({ weak: false }), 'high');
  assert.deepEqual(startQuality(null, software), { mode: 'auto', preset: 'minimal', settings: { ...PRESETS.minimal } });
  assert.equal(startQuality({ mode: 'auto', preset: 'medium' }, software).preset, 'minimal');
  assert.equal(firstGuess({ mode: 'auto', preset: 'high' }, false, true), 'minimal');
  const settings = { ...PRESETS.high };
  assert.deepEqual(startQuality({ mode: 'manual', settings }, software), { mode: 'manual', preset: null, settings });
});

test('under reduced motion an automatic preset keeps decorative motion off', () => {
  assert.equal(presetSettings('high', true).decor, false);
  assert.equal(presetSettings('high', false).decor, true);
  assert.equal(startQuality(null, { weak: false, reducedMotion: true }).settings.decor, false);
  assert.equal(PRESETS.high.decor, true, 'the preset itself is not changed');
});

test('the scene resolution scales the capped device pixel ratio and never goes under half a pixel', () => {
  assert.equal(pixelRatio(2, 1), 1.75);
  assert.equal(pixelRatio(1, 1), 1);
  assert.equal(pixelRatio(1, 0.7), 0.7);
  assert.equal(pixelRatio(2, 0.5), 0.88);
  assert.equal(pixelRatio(1, 0.25), 0.5);
  assert.equal(pixelRatio(NaN, 1), 1);
});

test('shadows: off casts nothing, only large keeps big casters, all keeps everything; the sun map follows', () => {
  assert.equal(castsAt('off', 10), false);
  assert.equal(castsAt('all', 0.05), true);
  assert.equal(castsAt('large', LARGE_CASTER_M), true);
  assert.equal(castsAt('large', LARGE_CASTER_M - 0.01), false);
  assert.deepEqual(['off', 'large', 'all'].map(sunShadow), ['off', 'low', 'high']);
  assert.equal(legacyQuality(PRESETS.high), true);
  assert.equal(legacyQuality(PRESETS.medium), false);
  assert.equal(legacyQuality(PRESETS.low), false);
});

test('particle density keeps at least four of a system that had them, and at least one', () => {
  assert.equal(densityCount(100, 1), 100);
  assert.equal(densityCount(100, 0.5), 50);
  assert.equal(densityCount(10, 0.25), 4);
  assert.equal(densityCount(3, 0.25), 3);
  assert.equal(densityCount(0, 0.5), 1);
  assert.equal(densityCount(40, 0), 4);
});

test('sameSettings compares every member', () => {
  assert.ok(sameSettings(PRESETS.high, { ...PRESETS.high }));
  for (const [k, v] of Object.entries({ scale: 0.5, shadows: 'off', particles: 0.25, fx: 'low', decor: false, lights: false, shading: 'simple' })) {
    assert.equal(sameSettings(PRESETS.high, { ...PRESETS.high, [k]: v }), false, k);
  }
});

test('median of frame times', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.ok(Number.isNaN(median([])));
});

test('the probe steps down while slow and stops on a measured preset; up once while fast', () => {
  const slow = PROBE_SLOW_MS + 5;
  const fast = PROBE_FAST_MS - 2;
  const mid = (PROBE_SLOW_MS + PROBE_FAST_MS) / 2;
  // a strong device: high is fast, nothing above it
  assert.deepEqual(decideProbe([{ preset: 'high', ms: fast }]), { preset: 'high', done: true });
  // high slow, medium fine
  assert.deepEqual(decideProbe([{ preset: 'high', ms: slow }]), { preset: 'medium', done: false });
  assert.deepEqual(decideProbe([{ preset: 'high', ms: slow }, { preset: 'medium', ms: mid }]), { preset: 'medium', done: true });
  // medium fast after high was slow: no second try of high
  assert.deepEqual(decideProbe([{ preset: 'high', ms: slow }, { preset: 'medium', ms: fast }]), { preset: 'medium', done: true });
  // everything slow ends on minimal
  assert.deepEqual(decideProbe([{ preset: 'high', ms: slow }, { preset: 'medium', ms: slow }]), { preset: 'low', done: false });
  assert.deepEqual(decideProbe([{ preset: 'high', ms: slow }, { preset: 'medium', ms: slow }, { preset: 'low', ms: slow }]), { preset: 'minimal', done: false });
  assert.deepEqual(decideProbe([{ preset: 'high', ms: slow }, { preset: 'medium', ms: slow }, { preset: 'low', ms: slow }, { preset: 'minimal', ms: slow }]), { preset: 'minimal', done: true });
  // low fast after minimal: climbs; minimal fast after low was slow: stays
  assert.deepEqual(decideProbe([{ preset: 'minimal', ms: fast }]), { preset: 'low', done: false });
  assert.deepEqual(decideProbe([{ preset: 'minimal', ms: fast }, { preset: 'low', ms: slow }]), { preset: 'minimal', done: true });
  // a weak guess on a fast device climbs, and comes back when the step up is slow
  assert.deepEqual(decideProbe([{ preset: 'low', ms: fast }]), { preset: 'medium', done: false });
  assert.deepEqual(decideProbe([{ preset: 'low', ms: fast }, { preset: 'medium', ms: fast }]), { preset: 'high', done: false });
  assert.deepEqual(decideProbe([{ preset: 'low', ms: fast }, { preset: 'medium', ms: fast }, { preset: 'high', ms: slow }]), { preset: 'medium', done: true });
  // a number that is not one is slow
  assert.deepEqual(decideProbe([{ preset: 'medium', ms: NaN }]), { preset: 'low', done: false });
});

test('the probe ends in at most one measurement per preset from any start', () => {
  for (const start of PRESET_IDS) {
    for (const pattern of [[1, 1, 1], [0, 0, 0], [1, 0, 1], [0, 1, 0]]) {
      const history = [];
      let next = { preset: start, done: false };
      let i = 0;
      while (!next.done) {
        history.push({ preset: next.preset, ms: pattern[i % 3] ? PROBE_SLOW_MS + 10 : PROBE_FAST_MS - 5 });
        next = decideProbe(history);
        i++;
        assert.ok(i <= PRESET_IDS.length, `${start} ${pattern}: ${JSON.stringify(history)}`);
      }
    }
  }
});

test('the probe judges by the display refresh: on 50 Hz 20 ms frames are fast, on a 30 Hz cap 33 ms frames are not slow', () => {
  // 50 Hz: 20 ms is a frame on every refresh, room to try the next preset up
  assert.deepEqual(decideProbe([{ preset: 'medium', ms: 20 }], 20), { preset: 'high', done: false });
  assert.deepEqual(decideProbe([{ preset: 'medium', ms: 20 }]), { preset: 'medium', done: true }, 'at 60 Hz it is middling');
  // a 30 Hz cap: high at the cap stays high; frames missing its refreshes step down
  assert.deepEqual(decideProbe([{ preset: 'high', ms: 1000 / 30 }], 1000 / 30), { preset: 'high', done: true });
  assert.deepEqual(decideProbe([{ preset: 'high', ms: 1000 / 15 }], 1000 / 30), { preset: 'medium', done: false });
  // faster displays keep the old lines
  assert.deepEqual(decideProbe([{ preset: 'high', ms: PROBE_SLOW_MS + 1 }], 1000 / 144), { preset: 'medium', done: false });
  assert.deepEqual(decideProbe([{ preset: 'low', ms: PROBE_FAST_MS }], 1000 / 144), { preset: 'medium', done: false });
});

test('hopeless frames go straight to the lowest preset; merely slow ones step down one', () => {
  const line = hopelessLine();
  assert.equal(line, PROBE_SLOW_MS * PROBE_HOPELESS);
  assert.deepEqual(decideProbe([{ preset: 'medium', ms: line + 1 }]), { preset: 'minimal', done: false });
  assert.deepEqual(decideProbe([{ preset: 'high', ms: 430 }]), { preset: 'minimal', done: false });
  assert.deepEqual(decideProbe([{ preset: 'medium', ms: line - 1 }]), { preset: 'low', done: false });
  // the lowest was measured already: done there
  assert.deepEqual(decideProbe([{ preset: 'minimal', ms: PROBE_FAST_MS - 1 }, { preset: 'low', ms: 400 }]), { preset: 'minimal', done: true });
  // a number that is not one steps down one, as before
  assert.deepEqual(decideProbe([{ preset: 'high', ms: NaN }]), { preset: 'medium', done: false });
  // on a 30 Hz cap the line follows the slow line of that display
  assert.equal(hopelessLine(1000 / 30), 1.5 * (1000 / 30) * PROBE_HOPELESS);
});

test('a hopeless run: enough frames in a row over the line, after the first ones of a preset', () => {
  const line = hopelessLine();
  const over = line + 50;
  const skip = Array(PROBE_HOPELESS_SKIP).fill(over);
  assert.equal(hopelessRun([]), false);
  assert.equal(hopelessRun([...skip, ...Array(PROBE_HOPELESS_RUN - 1).fill(over)]), false, 'one short');
  assert.equal(hopelessRun([...skip, ...Array(PROBE_HOPELESS_RUN).fill(over)]), true);
  assert.equal(hopelessRun(Array(PROBE_HOPELESS_RUN).fill(over)), false, 'the first frames of a preset do not count');
  assert.equal(hopelessRun([...skip, ...Array(PROBE_HOPELESS_RUN - 1).fill(over), 20]), false, 'a quick frame breaks the run');
  assert.equal(hopelessRun([...skip, 20, ...Array(PROBE_HOPELESS_RUN).fill(over)]), true, 'the run is the last frames');
  assert.equal(hopelessRun([...skip, ...Array(PROBE_HOPELESS_RUN).fill(over)], 1000 / 15), false, 'a slow display moves the line');
});

test('the scenery reaches everywhere except at the lowest detail', () => {
  assert.equal(sceneryReach(PRESETS.minimal), NEAR_SCENERY_M);
  assert.equal(sceneryReach({ ...PRESETS.low, scale: 0.5 }), NEAR_SCENERY_M);
  for (const id of ['low', 'medium', 'high']) assert.equal(sceneryReach(PRESETS[id]), null, id);
});

test('the old switches: «Качество» follows the choice, «Анимация» runs as in force but shows the choice and its lowering', () => {
  const high = PRESETS.high;
  // the governor took shadows and decor: dice, figurines and zones keep the choice; the loops stop
  assert.deepEqual(pageSwitches(high, { ...high, scale: 0.7, shadows: 'large', decor: false }),
    { quality: true, motion: false, motionShown: true, motionLowered: true });
  assert.deepEqual(pageSwitches(high, high), { quality: true, motion: true, motionShown: true, motionLowered: false });
  // the player's own choice of decor off is no lowering
  assert.deepEqual(pageSwitches({ ...high, decor: false }, { ...high, decor: false }),
    { quality: true, motion: false, motionShown: false, motionLowered: false });
  assert.equal(pageSwitches(PRESETS.medium, PRESETS.medium).quality, false);
});
