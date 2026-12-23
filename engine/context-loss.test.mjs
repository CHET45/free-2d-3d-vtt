// engine/context-loss.test.mjs
// A lost WebGL context stops the frame loop and shows the fatal screen; its return reloads the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watchContextLoss } from './context-loss.ts';

function page() {
  const canvas = new EventTarget();
  const calls = [];
  const off = watchContextLoss(canvas, {
    stop: () => calls.push('stop'),
    lost: () => calls.push('lost'),
    reload: () => calls.push('reload'),
  });
  return { canvas, calls, off };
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

test('unbound, the events reach nothing', () => {
  const p = page();
  p.off();
  p.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  p.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.deepEqual(p.calls, []);
});
