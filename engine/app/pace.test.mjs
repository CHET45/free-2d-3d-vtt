// The start probe of a 3D page: it measures only what is seen, neither in a hidden tab nor behind the curtain between two scenes.

import assert from 'node:assert/strict';
import { test } from 'node:test';

let now = 1000;
let timers = [];
performance.now = () => now;
const node = { classList: { add() {}, remove() {}, contains: () => false }, style: {}, setAttribute() {}, querySelector: () => null, remove() {} };
globalThis.document = { visibilityState: 'visible', activeElement: null, getElementById: () => node, addEventListener() {}, removeEventListener() {} };
globalThis.window = {
  setTimeout: (fn, ms) => timers.push({ fn, at: now + ms }),
  clearTimeout: (h) => { if (timers[h - 1]) timers[h - 1].fn = () => {}; },
  setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
};
const { createPace } = await import('./pace.ts');
const { curtain, CURTAIN_MS } = await import('../net/scene-curtain.ts');
const { createQualityControl } = await import('../settings/control.ts');

function setup() {
  const kv = new Map();
  const quality = createQualityControl({ get: (k) => kv.get(k) ?? null, set: (k, v) => kv.set(k, v) }, { weak: false, reducedMotion: false, software: false });
  const hooks = new Set();
  const pace = createPace(quality, { debug: false, afterLoss: false, addFrame: (h) => { hooks.add(h); return () => hooks.delete(h); } });
  pace.ready();
  /** Time goes on by `ms`; `drawn`: with frames. */
  const pass = (ms, drawn = true) => {
    for (const end = now + ms; now < end;) {
      now += 10;
      for (const t of timers) if (t.at <= now) { const { fn } = t; t.fn = () => {}; fn(); }
      if (drawn) for (const h of [...hooks]) h.tick(0.01, now);
    }
  };
  return { pace, pass, measuring: () => hooks.size > 0 };
}

test('the probe stops as soon as the curtain falls, and measures once it is off', () => {
  const { pace, pass, measuring } = setup();
  pass(1700);
  assert.equal(measuring(), true, 'the scene is measured after its start');
  curtain.raise('Другая');
  assert.equal(measuring(), false, 'not one more frame is counted');
  pass(CURTAIN_MS + 100, false);
  assert.equal(measuring(), false);
  assert.equal(pace.probing(), true, 'it waits');
  curtain.stayed(true);
  pass(600);
  assert.equal(measuring(), true);
});

test('a curtain that falls before the probe began holds it back', () => {
  timers = [];
  const { pass, measuring } = setup();
  curtain.raise('Другая');
  pass(CURTAIN_MS + 100, false);
  assert.equal(measuring(), false);
  curtain.stayed(true);
  pass(600);
  assert.equal(measuring(), true);
});
