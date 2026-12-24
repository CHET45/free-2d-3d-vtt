// Several figurines at once in 3D on the bench: the real table, store and layer of figurines on a fake socket; the scene
// is a floor with a step in it, a hole beyond it and a wall, and the camera looks at it from above.

import { dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';

const { settle, snapshot, tableBench, token, gm: gmChar } = await import('../table/ui/bench.mjs');
const { gmFigurineRows } = await import('./table/card-gm.ts');
const { attachTokens } = await import('../table/tokens/attach.ts');
const { mountGroup3d } = await import('./group3d.ts');

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const W = 1600;
const H = 900;
/** Past x = 10 the floor is half a metre higher, past x = 20 there is none. */
const floorOf = (x) => (x > 20 ? null : x > 10 ? 0.5 : 0);

function setup(tokens, { size = null, snap = null, wall = null } = {}) {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  const { ctx } = b.app;
  const layers = [];
  const keys = [];
  const frames = [];
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
  camera.position.set(8, 30, 18);
  camera.lookAt(8, 0, 4);
  camera.updateMatrixWorld();
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { clientWidth: W, clientHeight: H, getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) });
  const ray = new THREE.Raycaster();
  const hit = (x, y, plane) => {
    ray.setFromCamera(new THREE.Vector2(x / W * 2 - 1, -(y / H) * 2 + 1), camera);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  };
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let mode = null;
  const asks = (b.asks = []);
  Object.assign(ctx, {
    scene: new THREE.Scene(), rig: { camera, controls: { target: new THREE.Vector3() } },
    renderer: { domElement: canvas, capabilities: { getMaxAnisotropy: () => 1 }, compileAsync: async (o) => o },
    def: { lighting: 'day' }, device: { coarse: false, reducedMotion: false, weak: false }, state: { quality: true, labels: true, cutaway: true },
    markDirty() {}, markShadows() {}, redraw() {}, shownAt: () => true, footing: () => true, onToggle: () => () => {},
    pickGround(x, y) {
      const p = hit(x, y, ground);
      const y0 = p && floorOf(p.x);
      return p && y0 !== null ? p.setY(y0) : null;
    },
    depthAt: (x, y) => hit(x, y, wall ?? ground)?.distanceTo(camera.position) ?? Infinity,
    groundBelow(p, reach = 1.2, ask = {}) {
      asks.push(ask);
      const y = floorOf(p.x);
      return y === null || y > p.y + reach ? null : new THREE.Vector3(p.x, y, p.z);
    },
    addFrame: (h) => (frames.push(h), () => {}),
  });
  Object.assign(ctx.input, {
    layer: (h, order) => (layers.push({ h, order }), () => {}),
    bindKey: (code, fn, order = 0) => (keys.push({ code, fn, order }), () => {}),
    onMode: () => () => {},
    mode: () => mode?.id ?? null,
    enter: (m) => (mode = m),
    leave(id) {
      if (mode?.id !== id) return;
      const was = mode;
      mode = null;
      was.exit?.('leave');
    },
  });
  if (snap) b.table.slots.snapSpot = snap;
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  b.layer = attachTokens(b.table);
  b.group = mountGroup3d(b.table, b.layer, size);
  b.connect(snapshot({ you: { role: 'gm', name: 'Ведущий' }, chars: [gmChar('gob', 'Гоблин', { look: LOOK })], tokens }));
  b.frame = () => {
    for (const f of frames) f.tick?.(1 / 60, 0);
    for (const f of frames) f.place?.(W, H);
  };
  b.frame();
  b.frame();
  b.screen = (x, z, y = 0) => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
  };
  const ptr = ([x, y], o = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...o });
  const order = () => [...layers].sort((p, q) => q.order - p.order).map((l) => l.h);
  /** A press at one point of the screen, a move to another and a release there. `during` looks at the drag's last frame. */
  b.drag = (from, to, o = {}, how = 'drop', during = () => {}) => {
    if (mode && how === 'tap') return mode.click(ptr(from, o));
    const g = order().map((h) => h.down?.(ptr(from, o))).find(Boolean);
    if (!g) return how === 'tap' ? order().some((h) => h.click?.(ptr(from, o))) : false;
    if (how !== 'tap') {
      g.move(ptr(to, o));
      b.frame();
      during();
    }
    g.end(ptr(to, o), how);
    b.frame();
    return true;
  };
  b.tap = (at, o) => b.drag(at, at, o, 'tap');
  b.key = (code) => [...keys].sort((p, q) => q.order - p.order).find((k) => k.code === code && k.fn({ code, repeat: false, shift: false }));
  b.finals = () => b.socket.requests('token:move').filter((r) => r.final);
  b.spots = () => Object.fromEntries(b.finals().map((r) => [r.id, r.p.map((v) => +v.toFixed(2))]));
  return b;
}
const SHIFT = { shift: true };
/** The waist of a figurine on the floor: what a hand aims at. */
const WAIST = 0.8;
const row = (...xs) => xs.map((x, i) => token(`g${i}`, 'gob', { p: [x, floorOf(x) ?? 0, 4] }));

beforeEach(() => dom.reset());

test('Shift adds and takes out; Escape and a click aside let the group go', () => {
  const b = setup(row(1, 4, 7));
  const at = (x) => b.screen(x, 4, WAIST);
  b.tap(at(1));
  assert.equal(b.table.store.selection(), 'g0');
  b.tap(at(4), SHIFT);
  b.tap(at(7), SHIFT);
  assert.deepEqual(b.group.ids(), ['g0', 'g1', 'g2']);
  b.tap(at(4), SHIFT);
  assert.deepEqual(b.group.ids(), ['g0', 'g2']);
  b.key('Escape');
  assert.deepEqual(b.group.ids(), []);
  assert.equal(b.table.store.selection(), 'g0', 'the first Escape keeps the one chosen');
  b.tap(at(7), SHIFT);
  b.tap(b.screen(1, 12));
  assert.deepEqual(b.group.ids(), []);
});

test('a frame takes the figurines seen in it, and nothing moves; one behind a wall is left out', () => {
  const b = setup(row(1, 4, 7, 16));
  b.drag(b.screen(-1, 0), b.screen(8, 6), SHIFT);
  assert.deepEqual(b.group.ids().sort(), ['g0', 'g1', 'g2']);
  assert.equal(b.finals().length, 0);
  assert.equal(b.hud.querySelector('.gm-frame').hidden, true, 'the frame is gone with the hand');
  // a sheet of glass right before the camera: nothing behind it is seen
  const hid = setup(row(1, 4, 7), { wall: new THREE.Plane(new THREE.Vector3(0, 1, 0), -20) });
  hid.drag(hid.screen(-1, 0), hid.screen(8, 6), SHIFT);
  assert.deepEqual(hid.group.ids(), []);
});

test('one dragged takes the others along on this screen, and each lands on the floor under it', async () => {
  const b = setup(row(1, 4, 7));
  b.drag(b.screen(-1, 0), b.screen(8, 6), SHIFT);
  const feet = new THREE.Vector3();
  // the hand holds a figurine that is not the selected one: the group is taken by any of it
  const from = b.screen(1, 4, WAIST);
  const base = b.screen(1, 4);
  const to = b.screen(6, 7);
  b.drag(from, [to[0] + from[0] - base[0], to[1] + from[1] - base[1]], {}, 'drop', () => {
    b.layer.manager.handle('g1').feet(feet);
    assert.ok(Math.hypot(feet.x - 9, feet.z - 7) < 0.05, `${feet.toArray()}`);
    assert.ok(b.socket.requests('token:move').every((r) => r.id === 'g0'), 'only the one in hand is streamed');
  });
  await settle();
  assert.deepEqual(b.spots(), { g0: [6, 0, 7], g1: [9, 0, 7], g2: [12, 0.5, 7] });
  assert.equal(b.finals().length, 3);
  b.layer.manager.handle('g2').feet(feet);
  assert.ok(Math.abs(feet.y - 0.5) < 1e-6 && Math.abs(feet.x - 12) < 0.05, 'it stands there at once');
  assert.equal(b.group.ids().length, 3, 'the group stays');
  assert.ok(b.asks.length > 0 && b.asks.every((a) => a.feet && a.shown), 'the same floor as the hand finds, and one that is drawn');
});

test('carried by two clicks, the group goes too; one that would have no floor stays and the GM is told', async () => {
  const b = setup(row(4, 7));
  b.tap(b.screen(4, 4, WAIST));
  b.tap(b.screen(7, 4, WAIST), SHIFT);
  b.tap(b.screen(4, 4, WAIST));
  b.tap(b.screen(9, 6));
  await settle();
  assert.deepEqual(b.spots(), { g0: [9, 0, 6], g1: [12, 0.5, 6] });
  const edge = setup(row(4, 16));
  edge.tap(edge.screen(4, 4, WAIST));
  edge.tap(edge.screen(16, 4, WAIST + 0.5), SHIFT);
  edge.tap(edge.screen(4, 4, WAIST));
  edge.tap(edge.screen(9.5, 6));
  await settle();
  assert.deepEqual(Object.keys(edge.spots()), ['g0']);
  assert.match(edge.app.hints.at(-1), /остались на месте: 1/);
});

test('a drag given up and a turn in place leave the others where they were', async () => {
  const b = setup(row(1, 4, 7));
  b.drag(b.screen(-1, 0), b.screen(8, 6), SHIFT);
  b.drag(b.screen(1, 4, WAIST), b.screen(6, 7), {}, 'cancel');
  await settle();
  assert.deepEqual(b.finals().map((r) => r.id), ['g0'], 'only the one in hand goes back');
  b.table.store.select('g0');
  b.key('KeyQ');
  await settle();
  assert.deepEqual([...new Set(b.finals().map((r) => r.id))], ['g0']);
});

test('on a raised map the cells and the edges are kept', async () => {
  const cell = (v) => Math.floor(v / 1.5) * 1.5 + 0.75;
  const b = setup([token('g0', 'gob', { p: [3.75, 0, 3.75] }), token('g1', 'gob', { p: [6.75, 0, 3.75] })], {
    size: { w: 9, h: 9 }, snap: (_look, x, z) => [cell(Math.min(8.9, x)), cell(Math.min(8.9, z))],
  });
  b.tap(b.screen(3.75, 3.75, WAIST));
  b.tap(b.screen(6.75, 3.75, WAIST), SHIFT);
  b.tap(b.screen(3.75, 3.75, WAIST));
  b.tap(b.screen(5, 6.1));
  await settle();
  assert.deepEqual(b.spots(), { g0: [5.25, 0, 6.75], g1: [8.25, 0, 6.75] });
});

test('the menu of one of them is for them all', () => {
  const b = setup(row(1, 4));
  b.tap(b.screen(1, 4, WAIST));
  b.tap(b.screen(4, 4, WAIST), SHIFT);
  b.table.records.figurineMenu('g1', 10, 10);
  dom.flush();
  assert.match(text(b.hud.querySelector('.sh-pop')), /ВЫБРАНО ФИГУРОК: 2/);
});
