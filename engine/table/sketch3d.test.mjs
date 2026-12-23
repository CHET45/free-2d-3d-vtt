// «Карандаш» on a 3D page: the ribbons of the lines, and what the hand draws on the floors of a scene and on a raised map.
// The camera looks straight down from ten metres; the pointer's pixels are turned to the floor by a stand-in.

import { dom } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';

const { attachSketch3d, ribbons } = await import('./sketch3d.ts');
const settle = () => new Promise((r) => setImmediate(r));

/** A floor at 0, from x = 4 a table a metre high, from x = 6 a hole, from x = 8 the floor again. A metre is 100 pixels. */
const heightAt = (x) => (x < 4 ? 0 : x < 6 ? 1 : x < 8 ? null : 0);

function page(size = null, { floor = heightAt, riser = () => false } = {}) {
  const role = 'gm';
  const sent = [];
  const wired = new Map();
  const frames = [];
  const toggles = [];
  let mode = null;
  let roof = Infinity;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(5, 10, 5);
  camera.up.set(0, 0, -1);
  camera.lookAt(5, 0, 5);
  camera.updateMatrixWorld();
  const ctx = {
    scene: new THREE.Scene(), rig: { camera }, ui: { flashHint() {} }, device: { coarse: false }, redraw() {},
    renderer: { domElement: { clientHeight: 1000, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }) } },
    pickFace(x, y) {
      const h = floor(x / 100);
      return h === null ? null : { point: new THREE.Vector3(x / 100, h, y / 100), normal: new THREE.Vector3(0, riser(x / 100) ? 0 : 1, 0) };
    },
    shownAt: (y) => y < roof,
    addFrame: (h) => (frames.push(h), () => frames.splice(frames.indexOf(h), 1)),
    onToggle: (fn) => (toggles.push(fn), () => {}),
    input: {
      mode: () => mode?.id ?? null, onMode: () => () => {}, bindKey: () => () => {}, enter: (m) => (mode = m),
      leave(id) {
        if (mode?.id !== id) return;
        const m = mode;
        mode = null;
        m.exit();
      },
    },
  };
  const tools = [];
  const table = {
    ctx, role, toast: (m) => sent.push(['toast', m]),
    store: { campaign: () => ({ policy: { playerDraw: true } }), on: () => () => {}, wire: { on: (e, fn) => wired.set(e, fn), request: async (e, req) => (sent.push([e, req]), { ok: true, id: 'new', erased: 1 }) } },
    hudButtons: { refresh() {}, addTool: (o) => (tools.push(o), () => {}) },
  };
  const off = attachSketch3d(table, size);
  const p = (x, y) => ({ x, y, button: 0 });
  return {
    sent, ctx, off, frame: () => frames.forEach((f) => f.tick()), hear: (e, v) => wired.get(e)(v), mode: () => mode,
    hideFrom(y) {
      roof = y;
      toggles.forEach((fn) => fn('level:top', false));
    },
    tool: () => tools[0].toggle(),
    drag(...at) {
      const g = mode.down(p(...at[0]));
      if (!g) return false;
      for (const a of at.slice(1)) g.move(p(...a));
      g.end(p(...at.at(-1)), at.length > 1 ? 'drop' : 'tap');
      return true;
    },
    mesh: (name) => ctx.scene.getObjectByName(name),
  };
}

beforeEach(() => dom.reset());

test('a ribbon lies over its floor, as wide as a line, its edge under its colour; a dot is round', () => {
  const { position, color } = ribbons([{ color: 0, parts: [[[0, 0, 2], [3, 0, 2]]] }], 0.03);
  assert.equal(position.length, color.length);
  const xs = position.filter((_, i) => i % 3 === 0);
  const ys = position.filter((_, i) => i % 3 === 1);
  const zs = position.filter((_, i) => i % 3 === 2);
  assert.ok(ys.every((y) => Math.abs(y - 2.03) < 1e-9));
  assert.ok(Math.abs(Math.max(...zs) - 0.057) < 1e-3 && Math.abs(Math.min(...xs) + 0.057) < 1e-3 && Math.abs(Math.max(...xs) - 3.057) < 1e-3);
  assert.notDeepEqual(color.slice(0, 3), color.slice(-3));
  const dot = ribbons([{ color: 0, parts: [[[1, 1]]] }], 0).position;
  assert.equal(dot.length, 2 * 10 * 9, 'two discs of ten triangles');
  // a straight line of many points gets no joints, a corner gets one
  const straight = ribbons([{ color: 0, parts: [[[0, 0], [1, 0], [2, 0]]] }], 0).position.length;
  const corner = ribbons([{ color: 0, parts: [[[0, 0], [1, 0], [1, 1]]] }], 0).position.length;
  assert.equal(corner - straight, 2 * 10 * 9);
});

test('on a scene the points keep their heights, and the line breaks at a table and at a hole', async () => {
  const t = page();
  t.tool();
  t.drag(...Array.from({ length: 9 }, (_, i) => [100 + i * 110, 100]));
  await settle();
  const lines = t.sent.map(([, r]) => r.points);
  assert.equal(lines.length, 3);
  assert.ok(lines[0].every((p) => p[2] === 0 && p[0] < 4));
  assert.ok(lines[1].every((p) => p[2] === 1 && p[0] >= 4 && p[0] < 6));
  assert.ok(lines[2].every((p) => p[2] === 0 && p[0] >= 8));
  assert.equal(t.drag([700, 100]), false, 'nothing to draw on: the press is not the pencil\'s');
});

test('up a stair the line goes on, whatever upright the hand passes', async () => {
  // steps of 20 cm every 25 cm; half the way the pointer is on a riser
  const t = page(null, { floor: (x) => Math.floor(x / 0.25) * 0.2, riser: (x) => (x / 0.25) % 1 > 0.5 });
  t.tool();
  t.drag(...Array.from({ length: 20 }, (_, i) => [100 + i * 20, 100]));
  await settle();
  assert.equal(t.sent.length, 1);
  const { points } = t.sent[0][1];
  assert.ok(points[0][2] < 1 && points.at(-1)[2] > 3);
  // pressed on a riser: the line begins at the next step, and the camera does not turn
  assert.equal(t.drag([120, 100], [140, 100], [160, 100], [180, 100]), true);
  await settle();
  assert.equal(t.sent.length, 2);
  assert.equal(t.drag([120, 100]), true);
  await settle();
  assert.equal(t.sent.length, 2, 'a tap on a riser draws nothing');
});

test('the lines of the server are drawn; one on a hidden level is not, and the eraser of a floor leaves it', async () => {
  const t = page();
  t.frame();
  assert.equal(t.mesh('sketch').visible, false);
  t.hear('snapshot', { sketch: [{ id: 'low', color: 0, parts: [[[1, 1, 0], [3, 1, 0]]] }, { id: 'top', color: 1, parts: [[[1, 1, 3], [3, 1, 3]]] }] });
  t.frame();
  const both = t.mesh('sketch').geometry.getAttribute('position').count;
  assert.equal(t.mesh('sketch').visible, true);
  t.hideFrom(2);
  t.frame();
  assert.equal(t.mesh('sketch').geometry.getAttribute('position').count, both / 2);
  t.tool();
  t.mode().key({ code: 'KeyX' });
  t.drag([200, 50], [200, 150]);
  await settle();
  assert.deepEqual(t.sent, [['sketch:erase', { ids: ['low'] }]]);
  t.off();
  assert.ok(!t.mesh('sketch'));
});

test('on a raised map a line is flat, begins on the map and stays inside it', async () => {
  const t = page({ w: 8, h: 8, y: () => 0 });
  t.tool();
  // straight under the camera is the middle of the canvas; its height covers 2 · tan 25° · 10 m
  t.drag([500, 500], [400, 500], [980, 500]);
  await settle();
  const [[, { points }]] = t.sent;
  assert.ok(points.every((p) => p.length === 2 && p[0] <= 8 && p[1] <= 8));
  assert.ok(Math.abs(points[0][0] - 5) < 1e-6 && Math.abs(points[0][1] - 5) < 1e-6);
  assert.equal(points.at(-1)[0], 8);
  assert.equal(t.drag([980, 500]), false);
});

test('on an upper floor of a raised map a line lies at the height of that floor', async () => {
  const t = page({ w: 8, h: 8, y: () => 3 });
  t.tool();
  t.drag([500, 500], [400, 500]);
  await settle();
  const [[, { points }]] = t.sent;
  assert.ok(points.every((p) => p.length === 3 && p[2] === 3));
});
