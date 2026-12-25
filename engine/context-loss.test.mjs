// engine/context-loss.test.mjs
// A lost WebGL context stops the frame loop and shows the fatal screen; its return reloads the page. The loss is kept
// for the next load until a page has drawn long enough without one.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameBackText, CALM_MS, LOST_KEY, lostBefore, lostText, watchContextLoss } from './context-loss.ts';
import { createQualityControl } from './settings/control.ts';
import { PRESETS } from './settings/quality.ts';

function page(data = new Map()) {
  const kv = { get: (k) => data.get(k) ?? null, set: (k, v) => (v === null ? data.delete(k) : data.set(k, v)) };
  let timer = null;
  const canvas = new EventTarget();
  const calls = [];
  const off = watchContextLoss(canvas, {
    stop: () => calls.push('stop'),
    lost: () => calls.push('lost'),
    reload: () => calls.push('reload'),
    kv,
    after: (fn, ms) => {
      timer = { fn, ms };
      return () => (timer = null);
    },
  });
  const lose = () => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  return { canvas, calls, off, kv, lose, timer: () => timer };
}

test('a lost context stops the loop before the screen shows, and keeps the context restorable', () => {
  const p = page();
  const e = new Event('webglcontextlost', { cancelable: true });
  p.canvas.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true, 'the browser may give it back');
  assert.deepEqual(p.calls, ['stop', 'lost']);
  p.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  assert.deepEqual(p.calls, ['stop', 'lost'], 'told once');
});

test('the context given back reloads the page; a stray restore without a loss does nothing', () => {
  const p = page();
  p.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.deepEqual(p.calls, []);
  p.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  p.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.deepEqual(p.calls, ['stop', 'lost', 'reload']);
});

test('a loss is kept for the next load, which forgets it after a minute without another', () => {
  const data = new Map();
  const first = page(data);
  assert.equal(lostBefore(first.kv), false);
  first.lose();
  assert.equal(lostBefore(first.kv), true, 'before the page is loaded again, by whomever');
  assert.equal(first.timer(), null, 'a page without its graphics never counts as well');
  const next = page(data);
  assert.equal(lostBefore(next.kv), true);
  assert.equal(next.timer().ms, CALM_MS);
  next.timer().fn();
  assert.equal(lostBefore(next.kv), false);
  assert.equal(data.has(LOST_KEY), false);
});

test('unbound, the events reach nothing', () => {
  const p = page();
  p.off();
  p.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  p.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.deepEqual(p.calls, []);
});

test('the words promise «Низкое» only to a page that was above it', () => {
  const control = (preset, afterLoss = false) => {
    const kv = new Map();
    const q = createQualityControl({ get: (k) => kv.get(k) ?? null, set: (k, v) => void kv.set(k, v) }, { weak: false, reducedMotion: false });
    if (typeof preset === 'string') q.choose(preset);
    else q.set(preset);
    return createQualityControl({ get: (k) => kv.get(k) ?? null, set() {} }, { weak: false, reducedMotion: false, afterLoss });
  };
  assert.match(lostText(control('high')), /начнёт с «Низкого» качества/);
  for (const same of ['low', 'minimal']) {
    assert.doesNotMatch(lostText(control(same)), /качеств/, same);
    assert.equal(cameBackText(control(same, true)), null, same);
  }
  const own = { ...PRESETS.high, scale: 0.5 };
  assert.match(lostText(control(own)), /со сниженным качеством/);
  assert.match(cameBackText(control('high', true)), /«Низкое»/);
  assert.match(cameBackText(control(own, true)), /качество сейчас снижено/);
  assert.equal(cameBackText(control('high')), null);
});
