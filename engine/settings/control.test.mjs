// engine/settings/control.test.mjs
// The graphics settings of a page: the manual choice kept in the browser, the probe's automatic choice, the old
// switches «Качество» and «Анимация» as a temporary layer over them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atMostLow, createQualityControl } from './control.ts';
import { GOVERNOR_KEY, PRESETS, STORAGE_KEY } from './quality.ts';

function memory(init = {}) {
  const data = new Map(Object.entries(init));
  return {
    data,
    get: (k) => (data.has(k) ? data.get(k) : null),
    set: (k, v) => (v === null ? data.delete(k) : data.set(k, v)),
  };
}
const device = { weak: false, reducedMotion: false };
const stored = (kv) => JSON.parse(kv.data.get(STORAGE_KEY));

test('nothing stored: automatic, the device decides the first guess, nothing is written yet', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  assert.deepEqual(q.get(), PRESETS.high);
  assert.deepEqual(q.info(), { mode: 'auto', preset: 'high', transient: false });
  assert.equal(kv.data.size, 0);
  assert.deepEqual(createQualityControl(memory(), { weak: true, reducedMotion: false }).get(), PRESETS.low);
});

test('a manual preset is applied, kept in the browser and wins on the next load', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  const seen = [];
  q.onChange((s) => seen.push(s));
  q.choose('low');
  assert.deepEqual(q.get(), PRESETS.low);
  assert.equal(seen.length, 1);
  assert.deepEqual(q.info(), { mode: 'manual', preset: 'low', transient: false });
  assert.deepEqual(stored(kv), { v: 1, mode: 'manual', settings: PRESETS.low });
  const again = createQualityControl(kv, { weak: false, reducedMotion: true });
  assert.deepEqual(again.get(), PRESETS.low);
  assert.equal(again.info().mode, 'manual');
  // the probe's result never replaces a manual choice
  again.tryPreset('high');
  again.probed('high');
  assert.deepEqual(again.get(), PRESETS.low);
  assert.equal(stored(kv).mode, 'manual');
});

test('one manual setting turns the choice into custom settings from what is shown now', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  q.set({ particles: 0.25 });
  assert.deepEqual(q.get(), { ...PRESETS.high, particles: 0.25 });
  assert.equal(q.info().preset, 'custom');
  assert.deepEqual(stored(kv).settings, { ...PRESETS.high, particles: 0.25 });
  q.set({ particles: 1 });
  assert.equal(q.info().preset, 'high', 'back on a preset by its settings');
});

test('the probe tries presets without writing, and keeps its result as the next first guess', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  const seen = [];
  q.onChange((s) => seen.push(s.scale));
  q.tryPreset('medium');
  assert.deepEqual(q.get(), PRESETS.medium);
  assert.equal(kv.data.size, 0);
  q.probed('medium');
  assert.deepEqual(stored(kv), { v: 1, mode: 'auto', preset: 'medium' });
  assert.deepEqual(seen, [PRESETS.medium.scale], 'no second change for the same settings');
  assert.deepEqual(createQualityControl(kv, device).get(), PRESETS.medium);
});

test('«автоматически» goes back to the probe and asks for it', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  q.choose('low');
  let asked = 0;
  q.onAuto(() => asked++);
  q.auto();
  assert.equal(q.info().mode, 'auto');
  assert.equal(asked, 1);
  assert.equal(stored(kv).mode, 'auto');
});

test('reduced motion: an automatic preset has no decorative motion, a manual one keeps what was chosen', () => {
  const q = createQualityControl(memory(), { weak: false, reducedMotion: true });
  assert.equal(q.get().decor, false);
  q.tryPreset('medium');
  assert.equal(q.get().decor, false);
  q.choose('high');
  assert.equal(q.get().decor, true);
});

test('the old switch «Качество» is a temporary layer: off draws low, on puts the kept settings back exactly', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  q.set({ particles: 0.25 });
  const before = kv.data.get(STORAGE_KEY);
  q.override('quality', false);
  assert.deepEqual(q.get(), { ...PRESETS.low, decor: true }, 'low, with decorative motion as it was');
  assert.equal(q.info().transient, true);
  q.override('quality', true);
  assert.deepEqual(q.get(), { ...PRESETS.high, particles: 0.25 });
  assert.equal(q.info().transient, false);
  assert.equal(kv.data.get(STORAGE_KEY), before, 'never written');
});

test('the old switch «Качество» on, over kept low settings, draws high until it is put back', () => {
  const q = createQualityControl(memory(), device);
  q.choose('medium');
  q.override('quality', true);
  assert.deepEqual(q.get(), PRESETS.high);
  q.override('quality', false);
  assert.deepEqual(q.get(), PRESETS.medium, 'back to what was kept, not to low');
});

test('the switch «Анимация» from a script is temporary too; a manual choice drops the layer', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  q.override('motion', false);
  assert.equal(q.get().decor, false);
  assert.equal(kv.data.size, 0);
  q.override('motion', true);
  assert.equal(q.info().transient, false);
  q.override('quality', false);
  q.choose('medium');
  assert.equal(q.info().transient, false);
  assert.deepEqual(q.get(), PRESETS.medium);
});

test('scripted switches restored in the order they were changed end on the kept settings', () => {
  const q = createQualityControl(memory(), device);
  q.choose('high');
  // a perf script: quality off, then motion off; restored in the same order with the values from before
  q.override('quality', false);
  q.override('motion', false);
  q.override('quality', true);
  q.override('motion', true);
  assert.deepEqual(q.get(), PRESETS.high);
  assert.equal(q.info().transient, false);
});

test('a storage that throws costs only the memory of the choice', () => {
  const kv = { get() { throw new Error('denied'); }, set() { throw new Error('denied'); } };
  const q = createQualityControl(kv, device);
  q.choose('low');
  assert.deepEqual(q.get(), PRESETS.low);
  q.auto();
  q.probed('medium');
  assert.deepEqual(q.get(), PRESETS.medium);
});

test('a listener can be removed; get() returns a copy', () => {
  const q = createQualityControl(memory(), device);
  let n = 0;
  const off = q.onChange(() => n++);
  off();
  q.choose('low');
  assert.equal(n, 0);
  q.get().scale = 99;
  assert.equal(q.get().scale, PRESETS.low.scale);
});

test('back to automatic from custom settings starts from the device guess; autoPreset is null in manual mode', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  assert.equal(q.autoPreset(), 'high');
  q.set({ particles: 0.25 });
  assert.equal(q.autoPreset(), null);
  q.auto();
  assert.equal(q.autoPreset(), 'high');
  assert.deepEqual(q.get(), PRESETS.high);
  assert.deepEqual(stored(kv), { v: 1, mode: 'auto', preset: 'high' });
  const weak = createQualityControl(memory(), { weak: true, reducedMotion: false });
  weak.set({ scale: 0.5 });
  weak.auto();
  assert.equal(weak.autoPreset(), 'low');
});

test('a script previews a preset without keeping it; null puts the kept settings back', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  q.choose('medium');
  const before = kv.data.get(STORAGE_KEY);
  q.preview('low');
  assert.deepEqual(q.get(), PRESETS.low);
  assert.equal(q.info().transient, true);
  q.preview('medium');
  assert.equal(q.info().transient, false, 'the kept settings themselves');
  q.preview('high');
  q.preview(null);
  assert.deepEqual(q.get(), PRESETS.medium);
  assert.equal(kv.data.get(STORAGE_KEY), before);
});

test('reduced motion: the automatic preset is kept by id, so the panel lights it and the probe can start', () => {
  for (const weak of [false, true]) {
    const kv = memory();
    const q = createQualityControl(kv, { weak, reducedMotion: true });
    const guess = weak ? 'low' : 'high';
    assert.equal(q.autoPreset(), guess, `weak ${weak}`);
    assert.deepEqual(q.info(), { mode: 'auto', preset: guess, transient: false });
    q.tryPreset('medium');
    assert.equal(q.autoPreset(), 'medium');
    assert.equal(q.info().preset, 'medium');
    assert.equal(q.get().decor, false);
    q.probed('medium');
    assert.deepEqual(stored(kv), { v: 1, mode: 'auto', preset: 'medium' });
    assert.equal(createQualityControl(kv, { weak, reducedMotion: true }).autoPreset(), 'medium');
    q.choose('low');
    assert.equal(q.autoPreset(), null);
    q.auto();
    assert.equal(q.autoPreset(), 'low', 'back to automatic from a manual preset starts from it');
    assert.equal(q.get().decor, false);
  }
});

// ── The governor's layer: lowered under the choice, never above it, never kept ──

test('the governor lowers the settings in force under the choice; the choice, the mode and the storage stay', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  q.choose('high');
  const before = kv.data.get(STORAGE_KEY);
  const seen = [];
  q.onChange((s) => seen.push(s));
  assert.equal(q.lowered(), null);
  q.lower({ scale: 0.7, shadows: 'large' });
  assert.deepEqual(q.get(), { ...PRESETS.high, scale: 0.7, shadows: 'large' });
  assert.deepEqual(q.chosen(), PRESETS.high);
  assert.deepEqual(q.info(), { mode: 'manual', preset: 'high', transient: false });
  assert.deepEqual(q.lowered(), { scale: 0.7, shadows: 'large' });
  assert.equal(kv.data.get(STORAGE_KEY), before, 'nothing written');
  assert.deepEqual(seen, [{ ...PRESETS.high, scale: 0.7, shadows: 'large' }]);
  q.lower({ scale: 0.7, shadows: 'large' });
  assert.equal(seen.length, 1, 'the same lowering again tells nobody');
  q.lower(null);
  assert.deepEqual(q.get(), PRESETS.high);
  assert.equal(q.lowered(), null);
  assert.equal(seen.length, 2);
});

test('the governor can never raise anything above the choice', () => {
  const q = createQualityControl(memory(), device);
  q.choose('low');
  q.lower({ scale: 1, shadows: 'all', particles: 1, decor: true, fx: 'high', lights: true });
  assert.deepEqual(q.get(), PRESETS.low);
  assert.equal(q.lowered(), null);
});

test('a manual setting is made from the choice, not from what the governor lowered, and drops the lowering', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  q.lower({ scale: 0.7, shadows: 'off', decor: false });
  q.set({ particles: 0.5 });
  assert.deepEqual(stored(kv).settings, { ...PRESETS.high, particles: 0.5 });
  assert.deepEqual(q.get(), { ...PRESETS.high, particles: 0.5 });
  assert.equal(q.lowered(), null);
});

test('every new ceiling drops the lowering: a preset, the automatic choice, the probe, a script\'s layer', () => {
  const q = createQualityControl(memory(), device);
  const each = [
    () => q.tryPreset('medium'),
    () => q.probed('high'),
    () => q.preview('low'),
    () => q.preview(null),
    () => q.override('motion', false),
    () => q.choose('medium'),
    () => q.auto(),
  ];
  for (const fn of each) {
    q.lower({ scale: 0.5 });
    assert.equal(q.get().scale, 0.5);
    fn();
    assert.equal(q.lowered(), null, fn.toString());
    assert.deepEqual(q.get(), q.chosen());
  }
});

test('the governor\'s switch: on by default, off is kept in the browser, drops the lowering and refuses new ones', () => {
  const kv = memory();
  const q = createQualityControl(kv, device);
  assert.equal(q.governor(), true);
  let changes = 0;
  q.onChange(() => changes++);
  q.lower({ scale: 0.7 });
  q.setGovernor(false);
  assert.equal(q.governor(), false);
  assert.equal(kv.data.get(GOVERNOR_KEY), 'off');
  assert.equal(q.lowered(), null);
  assert.equal(changes, 2, 'the panel hears the switch');
  q.lower({ scale: 0.7 });
  assert.equal(q.lowered(), null, 'off: nothing is lowered');
  assert.equal(createQualityControl(kv, device).governor(), false, 'kept for the next load');
  q.setGovernor(true);
  assert.equal(q.governor(), true);
  assert.equal(kv.data.has(GOVERNOR_KEY), false);
  assert.equal(changes, 3);
  // a broken storage only loses the memory of the switch
  const broken = { get() { throw new Error('denied'); }, set() { throw new Error('denied'); } };
  const b = createQualityControl(broken, device);
  assert.equal(b.governor(), true);
  b.setGovernor(false);
  assert.equal(b.governor(), false);
});

test('after a loss of the graphics the page starts on «Низкое», and the kept choice stays kept', () => {
  const kv = memory();
  createQualityControl(kv, device).choose('high');
  const q = createQualityControl(kv, { ...device, afterLoss: true });
  assert.deepEqual(q.get(), PRESETS.low);
  assert.deepEqual(q.info(), { mode: 'manual', preset: 'low', transient: true });
  assert.deepEqual(stored(kv).settings, PRESETS.high);
  assert.deepEqual(createQualityControl(kv, device).get(), PRESETS.high, 'the load after that');
  q.choose('medium');
  assert.deepEqual(q.get(), PRESETS.medium, 'the player may choose at once');
  assert.deepEqual(createQualityControl(memory(), { ...device, afterLoss: true }).get(), PRESETS.low, 'the automatic choice too');
});

test('after a loss nothing goes up: «Минимальное» stays, own settings lose only what is above «Низкое»', () => {
  const q = createQualityControl(memory(), { weak: true, software: true, reducedMotion: false, afterLoss: true });
  assert.deepEqual(q.get(), PRESETS.minimal);
  assert.equal(q.info().transient, false);
  assert.deepEqual(atMostLow({ ...PRESETS.high, scale: 0.5, particles: 0.25 }), { ...PRESETS.low, scale: 0.5, particles: 0.25 });
});
