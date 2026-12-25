import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gridId } from '../../shared/sight/grid.ts';
import type { SightGrid } from '../../shared/sight/grid.ts';
import { createField, EXPLORED, NONE, SEEN, UNEXPLORED } from './field.ts';
import type { FogField } from './field.ts';

/** Voxels 0..19 along x and z, 0..9 up; a voxel is half a metre, no shift. */
const grid: SightGrid = { size: 0.5, shift: 0, min: [0, 0, 0], dims: [20, 10, 20] };
const UP = 2;
const side = (ix: number, iy: number, iz: number, face = UP) => gridId(grid, ix, iy, iz, face);
const ids = (...n: number[]) => Uint32Array.from(n).sort();
/** The state of one side of the voxel. */
function state(f: FogField, ix: number, iy: number, iz: number, face = UP): number {
  const at = [ix, iy, iz].map((v, i) => Math.floor((v - f.min[i]) / f.coarse));
  const i = (at[0] + f.dims[0] * (at[1] + f.dims[1] * at[2])) * 2;
  return (f.data[i + (face >> 2)] >> ((face & 3) * 2)) & 3;
}
const BIG = { texels: 4_000_000, side: 2048 };

test('a side is unexplored, explored or seen, and one without a surface around is as drawn', () => {
  const cells = ids(side(2, 0, 2), side(10, 0, 10), side(10, 0, 10, 0));
  const f = createField(grid, cells, BIG);
  f.set(new Uint32Array(0), new Uint32Array(0));
  assert.equal(state(f, 2, 0, 2), UNEXPLORED);
  assert.equal(state(f, 17, 5, 3), NONE);
  f.set(ids(side(2, 0, 2), side(10, 0, 10)), ids(side(10, 0, 10)));
  assert.equal(state(f, 2, 0, 2), EXPLORED);
  assert.equal(state(f, 10, 0, 10), SEEN);
  assert.equal(state(f, 10, 0, 10, 0), UNEXPLORED, 'another side of the voxel keeps its own');
  // what was seen is told whole every time
  f.set(ids(side(2, 0, 2)), new Uint32Array(0));
  assert.equal(state(f, 10, 0, 10), UNEXPLORED);
  assert.equal(f.at(1.1, 0.2, 1.1), EXPLORED);
  assert.equal(f.at(-40, 0, 0), NONE);
});

test('a surface without cells of its own takes the nearest state: along the surface, then around', () => {
  const f = createField(grid, ids(side(5, 0, 5), side(5, 0, 6)), BIG);
  f.set(ids(side(5, 0, 5)), ids(side(5, 0, 5)));
  assert.equal(state(f, 4, 0, 5), SEEN, 'the strip beside');
  assert.equal(state(f, 5, 0, 6), UNEXPLORED, 'a side of its own is never painted over');
  assert.equal(state(f, 5, 0, 5, 4), SEEN, 'another side of the voxel');
  assert.equal(state(f, 5, 2, 5), SEEN, 'a lamp a metre above');
  assert.equal(state(f, 5, 9, 5), SEEN, 'a pipe under the ceiling takes what is under it');
  assert.equal(state(f, 5, 18, 5), NONE, 'the sky does not');
  assert.equal(state(f, -1, 0, 5), NONE);
});

test('what stands over a floor that is seen is in its room, whatever unexplored side is nearer; a floor between ends it', () => {
  // the floor of a room, the underside of it, and outside the sill of a window beside the end of a bar
  const floor = side(5, 0, 5), under = side(5, 0, 5, 3), sill = side(6, 3, 5), hall = side(14, 0, 5), post = side(14, 5, 5, 0);
  const f = createField(grid, ids(floor, under, sill, hall, post), BIG);
  f.set(ids(floor, hall), ids(floor, hall));
  assert.deepEqual([state(f, 5, 3, 5), state(f, 5, 3, 5, 4)], [SEEN, SEEN], 'the top and the side of the end of the bar, a step from the sill');
  assert.equal(state(f, 5, 1, 5, 3), SEEN, 'the underside of a table is not the underside of the floor');
  assert.equal(state(f, 14, 5, 5, 1), SEEN, 'the front of the post has no cell');
  assert.equal(state(f, 14, 5, 5, 0), UNEXPLORED, 'its back has one');
  assert.equal(state(f, 6, 3, 5), UNEXPLORED);
  assert.equal(state(f, 6, 4, 5), UNEXPLORED, 'nothing goes sideways');
  assert.equal(state(f, 5, 0, 5, 3), UNEXPLORED);
  // an unexplored gallery over the seen floor
  const g = createField(grid, ids(floor, side(5, 5, 5)), BIG);
  g.set(ids(floor), ids(floor));
  assert.deepEqual([state(g, 5, 2, 5), state(g, 5, 6, 5), state(g, 5, 7, 5)], [SEEN, UNEXPLORED, UNEXPLORED]);
});

test('a side the sight missed among those it touched is one of them', () => {
  const plus = [side(4, 0, 5), side(6, 0, 5), side(5, 0, 4), side(5, 0, 6)];
  const f = createField(grid, ids(side(5, 0, 5), side(5, 0, 7), ...plus), BIG);
  f.set(ids(...plus), ids(...plus.slice(0, 2)));
  assert.equal(state(f, 5, 0, 5), EXPLORED, 'explored all round, seen from two sides');
  assert.equal(state(f, 5, 0, 7), UNEXPLORED);
  f.set(ids(...plus), ids(...plus.slice(0, 3)));
  assert.equal(state(f, 5, 0, 5), SEEN);
});

test('a state counted over the one before is the one counted at once', () => {
  let seed = 11;
  const rnd = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
  const cells = Uint32Array.from(new Set(Array.from({ length: 900 }, () => side(rnd(20), rnd(10), rnd(20), rnd(6))))).sort();
  const some = (from: number, n: number) => cells.filter((id) => id % 7 < n && id % 20 >= from);
  for (const o of [BIG, { texels: 2000, side: 2048 }]) {
    const f = createField(grid, cells, o);
    for (const [explored, visible] of [[some(0, 3), some(10, 1)], [some(0, 4), some(15, 2)], [some(18, 4), some(19, 1)], [cells, ids()], [ids(), ids(cells[5])]]) {
      const before = f.data.slice();
      const [from, to] = f.set(explored, visible)!;
      const layer = f.dims[0] * f.dims[1] * 2;
      assert.deepEqual([f.data.slice(0, from * layer), f.data.slice(to * layer)], [before.slice(0, from * layer), before.slice(to * layer)], 'the other layers stay');
      const whole = createField(grid, cells, o);
      whole.set(explored, visible);
      assert.deepEqual(f.data, whole.data);
      assert.equal(f.set(explored, visible), null, 'nothing new');
    }
    // one cell alone: far layers are not touched, near ones are
    const one = createField(grid, cells, o);
    one.set(ids(), ids());
    one.set(ids(cells[40]), ids());
    const once = createField(grid, cells, o);
    once.set(ids(cells[40]), ids());
    assert.deepEqual(one.data, once.data);
  }
});

test('a scene past the budget has several voxels to a texel, and the best of them counts', () => {
  const f = createField(grid, ids(side(0, 0, 0), side(1, 0, 0), side(18, 0, 18)), { texels: 2000, side: 2048 });
  assert.equal(f.coarse, 2);
  assert.ok(f.dims[0] * f.dims[1] * f.dims[2] <= 2000);
  f.set(ids(side(1, 0, 0)), new Uint32Array(0));
  assert.equal(state(f, 0, 0, 0), EXPLORED);
  assert.equal(state(f, 18, 0, 18), UNEXPLORED);
  assert.equal(createField(grid, ids(side(0, 0, 0)), { texels: 4_000_000, side: 16 }).coarse, 2);
});

test('what stands on an unexplored gallery stays dark over a seen ground floor; the foot of a table in the room does not', () => {
  // the ground floor is seen; 2.5 m over it a gallery nobody has been to, with a cell on its floor and one on its underside
  const [floor, gallery, ceiling] = [side(5, 0, 5), side(5, 5, 5), side(5, 5, 5, 3)];
  const f = createField(grid, ids(floor, gallery, ceiling), BIG);
  f.set(ids(floor), ids(floor));
  assert.deepEqual([0, 1, 2, 4, 5].map((face) => state(f, 5, 5, 5, face)), Array(5).fill(UNEXPLORED));
  // under a chest that stands on it the gallery has no cell
  const chest = createField(grid, ids(floor, side(6, 0, 5), side(6, 5, 5)), BIG);
  chest.set(ids(floor, side(6, 0, 5)), ids(floor, side(6, 0, 5)));
  assert.deepEqual([0, 1, 2, 4, 5].map((face) => state(chest, 5, 5, 5, face)), Array(5).fill(UNEXPLORED), 'the chest');
  // a table 1 m high whose top is not seen from the door
  const top = side(5, 2, 5);
  const room = createField(grid, ids(floor, top), BIG);
  room.set(ids(floor), ids(floor));
  assert.equal(state(room, 5, 2, 5, 2), UNEXPLORED, 'a side with a cell keeps its own state');
  assert.deepEqual([0, 1, 4, 5].map((face) => state(room, 5, 2, 5, face)), Array(4).fill(SEEN));
});
