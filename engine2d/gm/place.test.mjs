// The 2D placing mode with figurines that keep their places among themselves (a prepared encounter): the cells they land
// on, the edge of the map, and the mode itself with its preview on a stand-in canvas. A pixel is a map decimetre.

import '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInputCore } from '../../engine/input-core.ts';

const { arrangedSpots, copySpots, ringSpot2d, startPlacing2d } = await import('./place.ts');

const GRID = { step: 1.5, offset: [0, 0], show: true, snap: true };
const map = (grid = {}) => ({ map: { grid: { ...GRID, ...grid } }, size: { w: 30, h: 15 } });
const wolf = (x, z = 0) => ({ x, z, cells: 1 });

test('on the cells the order between them is the one they were kept in', () => {
  assert.deepEqual(arrangedSpots(map(), 10, 7, [wolf(0), wolf(1.5), wolf(-3, 1.5), { x: 3.75, z: 0.75, cells: 2 }], false),
    [[9.75, 6.75], [11.25, 6.75], [6.75, 8.25], [13.5, 7.5]]);
});

test('by the edge the whole group moves in and nobody is pushed onto another', () => {
  const list = [wolf(0), wolf(1.5), wolf(3), wolf(-1.5, 1.5)];
  const spots = arrangedSpots(map(), 29.9, 14.9, list, false);
  assert.deepEqual(spots.map(([x, z]) => [x - spots[0][0], z - spots[0][1]]), list.map((m) => [m.x, m.z]));
  assert.ok(spots.every(([x, z]) => x > 0 && x < 30 && z > 0 && z < 15));
  const free = arrangedSpots(map(), 0, 0, list, true);
  assert.deepEqual(free, [[1.5, 0], [3, 0], [4.5, 0], [0, 1.5]]);
});

test('on larger cells two that want one stand side by side', () => {
  const spots = arrangedSpots(map({ step: 3 }), 10, 7, [wolf(0), wolf(1.5), wolf(-1.5), wolf(0, 1.5)], false);
  assert.equal(new Set(spots.map(String)).size, 4);
});

test('Alt or a map without snapping leaves them exactly as they stood', () => {
  assert.deepEqual(arrangedSpots(map(), 10.1, 7.2, [wolf(0), wolf(0.7, 0.3)], true), [[10.1, 7.2], [10.1 + 0.7, 7.2 + 0.3]]);
  assert.deepEqual(arrangedSpots(map({ snap: false }), 10.1, 7.2, [wolf(0)], false), [[10.1, 7.2]]);
});

test('a map smaller than the group still holds every one of them', () => {
  const spots = arrangedSpots({ map: { grid: GRID }, size: { w: 6, h: 6 } }, 3, 3, [wolf(-6), wolf(0), wolf(6), wolf(9)], false);
  assert.ok(spots.every(([x, z]) => x >= 0 && x <= 6 && z >= 0 && z <= 6));
  assert.equal(new Set(spots.map(String)).size, 4);
});

test('copies step aside together from those who stand there, and one by one where all of them find no room', () => {
  const list = [wolf(0), wolf(1.5)];
  assert.deepEqual(copySpots(map(), 10, 7, list, []), [[9.75, 6.75], [11.25, 6.75]], 'under the mouse where nobody stands');
  const there = [{ x: 9.75, z: 6.75, cells: 1 }, { x: 11.25, z: 6.75, cells: 1 }];
  assert.deepEqual(copySpots(map(), 10, 7, list, there), [[9.75, 8.25], [11.25, 8.25]]);
  assert.deepEqual(copySpots(map(), 10, 7, [wolf(0)], there), [[9.75, 8.25]]);
  // an ogre of 2 × 2 beside one
  assert.deepEqual(copySpots(map(), 9, 6, [{ x: 0, z: 0, cells: 2 }], [{ x: 9, z: 6, cells: 2 }]), [[12, 6]]);
  const small = { map: { grid: GRID }, size: { w: 3, h: 3 } };
  assert.deepEqual(copySpots(small, 1, 1, list, [{ x: 0.75, z: 0.75, cells: 1 }, { x: 2.25, z: 2.25, cells: 1 }]).map(String).sort(), ['0.75,2.25', '2.25,0.75']);
});

test('the mode: a disc for each, dashes for the one behind a wall, one commit on the floor looked at', async () => {
  const input = createInputCore({ bodyClass() {} });
  const draws = [];
  const asked = [];
  const hints = [];
  const ctx = {
    ...map(), input, toMap: (x, y) => [x / 10, y / 10], markDirty() {},
    floors: { now: () => ({ id: 'up', y: 4 }) }, addDraw: (_layer, fn) => (draws.push(fn), () => draws.pop()),
    ui: { flashHint: (text) => hints.push(text), hud: { querySelector: () => null } },
  };
  // a wall along x = 12 between the second and the third
  const wire = { request: async (event, req) => (asked.push([event, req]), { ok: true, walls: [12, 0, 12, 15], low: [], doors: [] }) };
  const calls = [];
  const look = { color: '#112233', scale: 1 };
  startPlacing2d({ ctx, store: { wire } }, { title: 'Стая', color: '#fff', hidden: () => true, count: 3, commit: (p) => void calls.push(p), figures: [0, 1.5, 3].map((x) => ({ look, at: [x, 0, 0] })) });
  const at = (o = {}) => ({ id: 1, x: 100, y: 70, button: 0, buttons: 0, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...o });
  input.move(at());
  assert.equal(input.frame().hover.hover.tip, 'Стая, скрытно');
  assert.match(hints[0], /куда поставить: Стая, скрытно\. Alt/);
  const rims = [];
  const g = { beginPath() {}, arc() {}, fill() {}, stroke() { rims.push([this.strokeStyle, this.dash.length]); }, setLineDash(d) { this.dash = d; } };
  const paint = () => draws[0](g, { view: { scale: 10 }, toScreen: (x, z) => [x * 10, z * 10] });
  paint();
  await new Promise((r) => setTimeout(r, 0));
  rims.length = 0;
  paint();
  assert.deepEqual(asked, [['walls:parts', { floor: 'up' }]]);
  assert.deepEqual(rims, [['#112233', 0], ['#112233', 0], ['#ff5a5a', 2]]);
  input.down(at({ buttons: 1 }));
  input.up(at({ t: 10 }));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [[[9.75, 4, 6.75], [11.25, 4, 6.75], [12.75, 4, 6.75]]]);
  assert.equal(input.mode(), null);
});

test('a spot chosen before the figurine: the group stands on its cells there at once, on the floor of the spot, without the mode', () => {
  const input = createInputCore({ bodyClass() {} });
  const calls = [];
  const ctx = { ...map(), input, floors: { now: () => ({ id: null, y: 0 }) } };
  startPlacing2d({ ctx }, { title: 'Волк ×2', color: '#fff', count: 2, commit: (p) => void calls.push(p) }, [10, 4, 7]);
  assert.equal(input.mode(), null);
  assert.equal(calls[0].length, 2);
  assert.deepEqual(calls[0][0], [9.75, 4, 6.75]);
  assert.notDeepEqual(calls[0][0], calls[0][1]);
});

test('the ring of a chosen spot shows on its own floor alone', () => {
  const draws = [];
  let arcs = 0;
  let y = 4;
  const floors = { now: () => ({ y }), of: (v) => (v >= 4 ? 1 : 0) };
  const off = ringSpot2d({ ctx: { ...map(), floors, markDirty() {}, addDraw: (_layer, fn) => (draws.push(fn), () => draws.pop()) } }, [10, 4, 7]);
  const g = { beginPath() {}, arc: () => arcs++, stroke() {}, setLineDash() {} };
  const f = { view: { scale: 10 }, toScreen: (x, z) => [x, z] };
  draws[0](g, f);
  y = 0;
  draws[0](g, f);
  assert.equal(arcs, 1);
  off();
  assert.equal(draws.length, 0);
});
