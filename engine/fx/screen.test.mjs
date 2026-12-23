// The overlay canvas and the CSS of the WebGL canvas: drawings run only after the camera is final, and with nobody
// asking the canvas styles are exactly what they were before.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as THREE from 'three';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

const { createScreen } = await import('./screen.ts');

function fake2d(log) {
  return {
    setTransform: (...a) => log.push(['setTransform', ...a]),
    clearRect: (...a) => log.push(['clearRect', ...a]),
    save: () => log.push(['save']),
    restore: () => log.push(['restore']),
  };
}

function setup({ transform = '', filter = '' } = {}) {
  const log = [];
  const overlay = { className: '', width: 0, height: 0, style: {}, remove: () => log.push(['removed']), getContext: () => fake2d(log) };
  globalThis.document = { createElement: (tag) => (assert.equal(tag, 'canvas'), overlay) };
  globalThis.devicePixelRatio = 3;
  const appended = [];
  const camera = new THREE.PerspectiveCamera(60, 2, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const canvas = { style: { transform, filter } };
  const host = {
    root: { clientWidth: 800, clientHeight: 400, appendChild: (el) => appended.push(el) },
    renderer: { domElement: canvas },
    camera,
  };
  const screen = createScreen(host);
  return { screen, log, overlay, canvas, appended, camera };
}

test('the overlay is appended to the root with its class', () => {
  const { overlay, appended, screen } = setup();
  assert.deepEqual(appended, [overlay]);
  assert.equal(overlay.className, 'fx-overlay');
  assert.equal(screen.width, 800);
  assert.equal(screen.height, 400);
});

test('nothing queued: paint touches nothing', () => {
  const { screen, log } = setup();
  screen.paint(800, 400);
  assert.deepEqual(log, []);
});

test('queued drawings run in paint on a context scaled to CSS pixels, at most twice the pixel ratio', () => {
  const { screen, log, overlay } = setup();
  const seen = [];
  screen.draw((g, w, h) => seen.push([w, h]));
  assert.deepEqual(seen, [], 'not before paint');
  screen.apply();
  screen.paint(640, 360);
  assert.deepEqual(seen, [[640, 360]]);
  assert.equal(overlay.width, 1280);
  assert.equal(overlay.height, 720);
  assert.deepEqual(log.find((c) => c[0] === 'setTransform'), ['setTransform', 2, 0, 0, 2, 0, 0]);
  assert.equal(screen.width, 640);
  log.length = 0;
  screen.paint(640, 360);
  assert.ok(log.some((c) => c[0] === 'clearRect'), 'once more to clear what was drawn');
  log.length = 0;
  screen.paint(640, 360);
  assert.deepEqual(log, [], 'then idle');
});

test('a drawing that throws does not stop the others', () => {
  const { screen } = setup();
  let ran = false;
  screen.draw(() => {
    throw new Error('bad');
  });
  screen.draw(() => (ran = true));
  screen.paint(800, 400);
  assert.ok(ran);
});

test('drawings of a frame that was never painted are dropped', () => {
  const { screen } = setup();
  let count = 0;
  screen.draw(() => count++);
  screen.apply();
  screen.draw(() => count++);
  screen.apply();
  screen.paint(800, 400);
  assert.equal(count, 1);
});

test('shake moves both canvases, clamped to 2% of the smaller side; nobody asking restores the old style', () => {
  const { screen, canvas, overlay } = setup({ transform: 'none', filter: '' });
  screen.shake(0.01, 0);
  screen.shake(0.05, -0.005);
  screen.apply();
  assert.equal(canvas.style.transform, 'translate(8px, -2px) scale(1.04)');
  assert.equal(overlay.style.transform, canvas.style.transform);
  screen.apply();
  assert.equal(canvas.style.transform, 'none');
  assert.equal(overlay.style.transform, '');
});

test('impact inverts the WebGL canvas for the frames that ask', () => {
  const { screen, canvas } = setup({ filter: 'blur(0px)' });
  screen.impact();
  screen.apply();
  assert.equal(canvas.style.filter, 'grayscale(1) contrast(3) invert(1)');
  screen.apply();
  assert.equal(canvas.style.filter, 'blur(0px)');
});

test('project gives CSS pixels, and null behind the camera', () => {
  const { screen } = setup();
  const c = screen.project(new THREE.Vector3(0, 0, 0));
  assert.ok(Math.abs(c.x - 400) < 1e-6 && Math.abs(c.y - 200) < 1e-6);
  assert.equal(screen.project(new THREE.Vector3(0, 0, 10)), null);
});

test('dispose removes the overlay and gives the canvas its style back', () => {
  const { screen, canvas, log } = setup({ transform: 'none' });
  screen.shake(0.01, 0.01);
  screen.impact();
  screen.apply();
  screen.dispose();
  assert.equal(canvas.style.transform, 'none');
  assert.equal(canvas.style.filter, '');
  assert.ok(log.some((c) => c[0] === 'removed'));
});
