import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playersMap, readMap2d } from './map2d.ts';
import type { MapWall } from './map2d.ts';
import type { Vec2 } from './model.ts';
import { insidePolygon } from './mask.ts';
import { beside, bitOf, blocking, bodyOf, clearWay, common, freeStep, holding, joined, knownPieces, litArea, mapEdge, markSeen, openLeaves, refitSeen, seenArea, seenBytes, seenGrid, seesBody, seesPast, softRuns, uncovered } from './walls.ts';
import type { Area } from './walls.ts';

/** A map of 20 × 10 m cut in two at x = 10, with a door from z = 4 to 6. */
const HALVES: MapWall[] = [{ a: [10, 0], b: [10, 4] }, { a: [10, 4], b: [10, 6], door: 'mid' }, { a: [10, 6], b: [10, 10] }];
const SHUT = blocking(HALVES, new Set());
const OPEN = blocking(HALVES, new Set(['mid']));

const size = (area: readonly Vec2[]): number => Math.abs(area.reduce((n, [x, z], i) => {
  const [x2, z2] = area[(i + 1) % area.length];
  return n + (x * z2 - x2 * z) / 2;
}, 0));

test('a closed door stops sight, an open one does not, and a wall is no window', () => {
  assert.equal(SHUT.length, 3);
  assert.equal(OPEN.length, 2);
  assert.equal(clearWay(SHUT, 5, 5, 15, 5), false);
  assert.equal(clearWay(OPEN, 5, 5, 15, 5), true);
  assert.equal(clearWay(OPEN, 5, 5, 15, 1), false);
  assert.equal(clearWay(SHUT, 5, 5, 9, 1), true);
  // no way slips between two walls that meet
  assert.equal(clearWay(SHUT, 5, 4, 15, 4), false);
});

test('the seen area is the room, and through the open door a wedge of the next one', () => {
  const room = seenArea(SHUT, [5, 5], 20, 10);
  assert.ok(Math.abs(size(room) - 100) < 0.05, `${size(room)}`);
  assert.ok(room.every(([x]) => x <= 10.001));
  const wedge = seenArea(OPEN, [5, 5], 20, 10);
  // from 2 m wide at the door to 6 m at the far edge
  assert.ok(Math.abs(size(wedge) - 140) < 0.1, `${size(wedge)}`);
  assert.ok(Math.abs(size(seenArea([], [5, 5], 20, 10)) - 200) < 0.01);
  assert.equal(seenArea([], [5, 5], 20, 10).length, 4, 'nothing but the corners');
});

test('a figurine is seen by its side too, but not by a side the wall itself cuts off', () => {
  const corner = blocking([{ a: [5, 5], b: [5, 0] }], new Set());
  // its middle is behind the end of the wall, its lower side is not
  assert.equal(clearWay(corner, 0, 5.05, 8, 4.9), false);
  assert.equal(seesBody(corner, [0, 5.05], 8, 4.9), true);
  // it stands right behind a thin wall: the spot of its body on this side of the wall does not count
  assert.equal(seesBody(SHUT, [5, 5], 10.2, 5), false);
  // an eye on a wall looks to both sides
  assert.equal(seesBody(SHUT, [10, 5], 15, 5) && seesBody(SHUT, [10, 5], 5, 5), true);
});

test('what was seen is kept by cells, and goes with the picture or keeps its metres', () => {
  const g = seenGrid(20, 10);
  assert.deepEqual(g, { cols: 80, rows: 40 });
  assert.deepEqual(seenGrid(400, 100), { cols: 256, rows: 64 });
  const bits = new Uint8Array(seenBytes(g));
  assert.equal(markSeen(bits, g, 20, 10, [[0, 0], [10, 0], [10, 10], [0, 10]]), true);
  assert.equal(markSeen(bits, g, 20, 10, [[1, 1], [5, 1], [5, 5], [1, 5]]), false, 'nothing new');
  const at = (b: Uint8Array, gg: typeof g, x: number, z: number): boolean => bitOf(b, z * gg.cols + x);
  assert.equal(at(bits, g, 39, 20), true);
  assert.equal(at(bits, g, 40, 20), false);
  // twice as large: with the picture the left half stays the left half, by metres it is the left quarter
  const big = seenGrid(40, 20);
  const withPicture = refitSeen(bits, g, big, 1, 1);
  assert.equal(at(withPicture, big, 79, 40), true);
  assert.equal(at(withPicture, big, 80, 40), false);
  const byMetres = refitSeen(bits, g, big, 2, 2);
  assert.equal(at(byMetres, big, 39, 20), true);
  assert.equal(at(byMetres, big, 41, 20), false);
  assert.equal(at(byMetres, big, 10, 50), false);
});

test('a door asked of itself is looked past, and the walls beside a body are those that may part it', () => {
  assert.equal(clearWay(SHUT, 5, 5, 15, 5, 'mid'), true);
  assert.equal(clearWay(SHUT, 5, 5, 15, 1, 'mid'), false);
  assert.deepEqual([beside(SHUT, 9.8, 2).length, beside(SHUT, 5, 5).length], [1, 0]);
});

test('a figurine goes straight where no wall stands, never onto one, and off one it was put on', () => {
  const bars = holding([...HALVES, { a: [0, 8], b: [10, 8], low: true }], new Set());
  assert.equal(freeStep(bars, [5, 5], [9, 5]), true);
  assert.equal(freeStep(bars, [5, 5], [5, 9]), false);
  assert.equal(freeStep(bars, [5, 5], [5, 8]), false);
  assert.equal(freeStep(bars, [5, 8], [5, 9]), true);
  assert.equal(freeStep(bars, [5, 5], [15, 5]), false);
  assert.equal(freeStep(holding(HALVES, new Set(['mid'])), [5, 5], [15, 5]), true);
  assert.deepEqual(blocking([{ a: [0, 8], b: [10, 8], low: true }], new Set()), []);
});

test('walls glued along one line leave no gap: a wall a little to the side stays whole', () => {
  const old: MapWall[] = [{ a: [0, 5], b: [10, 5] }];
  assert.deepEqual(uncovered(old, [5, 5], [15, 5]), [{ a: [10, 5], b: [15, 5] }]);
  assert.deepEqual(uncovered(old, [5, 5.015], [15, 5.015]), [{ a: [5, 5.015], b: [15, 5.015] }]);
  // asked to look farther aside, as for a door: it begins at the very end of the other
  assert.deepEqual(uncovered(old, [5, 5.015], [15, 5.015], 0.02), [{ a: [10, 5], b: [15, 5.015] }]);
  for (const near of [undefined, 0.02]) {
    const segs = blocking([...old, ...uncovered(old, [5, 5.015], [15, 5.015], near)], new Set());
    assert.equal(freeStep(segs, [10.6, 4.95], [9.4, 5.07]), false);
  }
});

test('in the dark an eye sees a ring round itself, less what the walls take from it', () => {
  const far = (area: readonly Vec2[], x: number, z: number) => area.map((p) => Math.hypot(p[0] - x, p[1] - z));
  const open = seenArea([], [10, 10], 20, 20, 3);
  assert.ok(far(open, 10, 10).every((r) => r >= 2.999 && r < 3.01), 'a circle, not a hair short');
  // a wall two metres to the right cuts the ring, one past its edge leaves it
  const wall = (x: number) => blocking([{ a: [x, 0], b: [x, 20] }], new Set());
  const cut = seenArea(wall(12), [10, 10], 20, 20, 3);
  assert.ok(cut.every(([x]) => x <= 12.001) && far(cut, 10, 10).some((r) => r > 2.99));
  assert.deepEqual(seenArea(wall(14), [10, 10], 20, 20, 3), open);
  assert.ok(seenArea([], [1, 1], 20, 20, 3).every(([x, z]) => x >= 0 && z >= 0), 'never past the edge of the map');
  assert.equal(seesPast([], [], [10, 10], 13.2, 10, 3), true, 'a side of the body is near enough');
  assert.equal(seesPast([], [], [10, 10], 13.5, 10, 3), false);
  assert.equal(seesPast([], [], [10, 10], 19, 10), true, 'by daylight any far');
});

test('a figurine of several cells is seen by a part of it from round a corner, never through the wall it stands by', () => {
  // the wall ends at z = 6: from (5, 5) all under the line to (12.2, 6.44) is behind it
  const wall = blocking([{ a: [10, 0], b: [10, 6] }], new Set());
  const sees = (cells: number, x: number, z: number): boolean => {
    const body = bodyOf(cells, 1.5);
    return seesPast(wall, beside([...wall, ...mapEdge(20, 10)], x, z, body.r), [5, 5], x, z, Infinity, undefined, body);
  };
  assert.deepEqual([1, 2, 3].map((n) => sees(n, 12.2, 5.5)), [false, true, true]);
  assert.deepEqual([1, 2, 3].map((n) => sees(n, 12.2, 4)), [false, false, false], 'nothing of it shows');
  assert.deepEqual([1, 2, 3, 6].map((n) => sees(n, 10.5, 1)), [false, false, false, false], 'its side pokes through the wall, and past the edge of the map');
  assert.deepEqual([bodyOf(1, 1.5).r, bodyOf(1, 5).r], [0.35, 0.35], 'one of a cell as before');
  for (const n of [2, 3, 6]) assert.ok(bodyOf(n, 1.5).spots.every(([x, z]) => Math.hypot(x, z) < (n * 1.5 * 0.86) / 2), 'inside what is drawn');
});

/** Positive for an area that turns as the page expects: painted together, two of them never cancel out. */
const turn = ({ pts }: Area): number => pts.reduce((n, [x, z], i) => {
  const [x2, z2] = pts[(i + 1) % pts.length];
  return n + (x * z2 - x2 * z) / 2;
}, 0);
/** A repeatable random number, 0..1. */
const random = (from: number) => (): number => ((from = (Math.imul(from, 1664525) + 1013904223) >>> 0) / 4294967296);
/** How far a point lies from the nearest edge of the areas. */
const edgeGap = (areas: readonly Area[], x: number, z: number): number => Math.min(Infinity, ...areas.flatMap(({ pts }) => pts.map(([ax, az], i) => {
  const [bx, bz] = pts[(i + 1) % pts.length];
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
})));

test('what a lamp lights ends soft where its light ends, and hard at a wall', () => {
  const free = litArea([], [10, 5], 20, 10, 3);
  assert.ok(free.soft.every(Boolean));
  assert.deepEqual(softRuns(free.soft), [0, free.pts.length]);
  assert.deepEqual(seenArea(SHUT, [5, 5], 20, 10), litArea(SHUT, [5, 5], 20, 10).pts);
  const cut = litArea(SHUT, [8, 5], 20, 10, 4);
  cut.pts.forEach(([x, z], i) => {
    const [x2, z2] = cut.pts[(i + 1) % cut.pts.length];
    // along the wall, and nowhere else
    assert.equal(cut.soft[i], !(x > 9.99 && x2 > 9.99), `${x} ${z} to ${x2} ${z2}`);
  });
  assert.deepEqual(softRuns([false, true, true, false, true]), [1, 2, 4, 1]);
  assert.deepEqual(softRuns([true, false, true]), [2, 2], 'a run goes on over the end of the list');
  assert.deepEqual(softRuns([false, false]), []);
});

test('of what a lamp lights an eye sees what lies in both areas', () => {
  // the lamp is in the other room and shines out through the open door
  const lamp = litArea(OPEN, [13, 5], 20, 10, 5);
  const seen = common(litArea(OPEN, [5, 5], 20, 10), lamp);
  assert.ok(seen.length > 0 && seen.every((a) => turn(a) > 0));
  assert.ok(seen.some((a) => insidePolygon(a.pts, 13, 5)), 'the lamp itself');
  assert.ok(seen.some((a) => insidePolygon(a.pts, 9, 5)), 'and the light on this side of the door');
  assert.ok(!seen.some((a) => insidePolygon(a.pts, 13, 9)), 'but not the corner the wall hides');
  assert.deepEqual(common(litArea(SHUT, [5, 5], 20, 10), litArea(SHUT, [13, 5], 20, 10, 5)), [], 'a closed door lets nothing out');
  // an eye beside the lamp in an empty place sees all of its light
  const whole = litArea([], [10, 5], 20, 10, 3);
  const all = common(litArea([], [4, 5], 20, 10), whole);
  assert.equal(all.length, 1);
  assert.ok(Math.abs(turn(all[0]) - turn(whole)) < 0.02);
  assert.ok(all[0].soft.filter(Boolean).length >= whole.pts.length - 2);
});

test('the common part of two areas is right wherever the walls, the eye and the lamp stand', () => {
  const rnd = random(11);
  for (let round = 0; round < 60; round++) {
    // walls along a grid, so that many lie on one line and on the edges of both areas, and a few aslant
    const walls: MapWall[] = Array.from({ length: 24 }, (_, i) => {
      const [x, z] = [Math.floor(rnd() * 19) + 0.5, Math.floor(rnd() * 14) + 0.5];
      return { a: [x, z], b: i % 6 === 0 ? [x + rnd() * 3 + 0.1, z + rnd() * 3 + 0.1] : i % 2 ? [x + 2, z] : [x, z + 2] };
    });
    const segs = blocking(walls, new Set());
    const a = litArea(segs, [rnd() * 20, rnd() * 15], 20, 15);
    const b = litArea(segs, [rnd() * 20, rnd() * 15], 20, 15, 3 + rnd() * 6);
    const both = common(a, b);
    for (const piece of both) assert.ok(turn(piece) > 0);
    for (let i = 0; i < 300; i++) {
      const [x, z] = [rnd() * 20, rnd() * 15];
      if (edgeGap([a, b, ...both], x, z) < 0.01) continue;
      assert.equal(both.some((p) => insidePolygon(p.pts, x, z)), insidePolygon(a.pts, x, z) && insidePolygon(b.pts, x, z), `round ${round}: ${x}, ${z}`);
    }
  }
});

test('six hundred walls are looked past in good time', () => {
  const many: MapWall[] = [];
  for (let i = 0; i < 600; i++) many.push({ a: [(i % 30) * 3 + 1, Math.floor(i / 30) * 4 + 1], b: [(i % 30) * 3 + 2.5, Math.floor(i / 30) * 4 + 2] });
  const segs = blocking(many, new Set());
  // the best of some: a machine busy with other tests says nothing about this
  let best = Infinity;
  for (let i = 0; i < 5 && best >= 400; i++) {
    const t0 = performance.now();
    assert.ok(seenArea(segs, [45, 40], 90, 80).length > 100);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < 400, 'one look');
});

test('map.json reads its walls, says what is wrong with one, and gives players none', () => {
  const raw = { v: 1, image: 'a.webp', width: 20, places: [] };
  const plain = readMap2d(raw);
  assert.ok(plain.ok && !('walls' in plain.value), 'a map without walls is as it was');
  const read = readMap2d({ ...raw, walls: [...HALVES, { a: [0, 0], b: [1, 0], gm: true }] });
  assert.ok(read.ok);
  assert.deepEqual(read.value.walls, [...HALVES, { a: [0, 0], b: [1, 0] }], 'only a door is the GM\'s to open');
  const more = readMap2d({ ...raw, walls: [{ a: [0, 0], b: [1, 0], low: true }], pass: true, entry: [3, 4], sight: 9 });
  assert.ok(more.ok);
  assert.deepEqual([more.value.walls, more.value.pass, more.value.entry, more.value.sight], [[{ a: [0, 0], b: [1, 0], low: true }], true, [3, 4], 9]);
  for (const m of [read.value, more.value]) assert.deepEqual(playersMap(m), plain.ok && plain.value);
  for (const [bad, path] of [[{ entry: [1] }, '/entry'], [{ entry: [-1, 2] }, '/entry'], [{ pass: 1 }, '/pass'], [{ sight: 0 }, '/sight'], [{ sight: '9' }, '/sight']] as const) {
    const r = readMap2d({ ...raw, ...bad });
    assert.equal(r.ok ? null : r.issues[0].path, path);
  }
  for (const [walls, at] of [
    ['x', '/walls'], [[{ a: [0, 0] }], '/walls/0'], [[{ a: [0, 0], b: [0, 0.01] }], '/walls/0'], [[{ a: [0, 0], b: [0, -1] }], '/walls/0'],
    [[{ a: [0, 0], b: [0, 1], door: 'A b' }], '/walls/0/door'], [[HALVES[1], HALVES[1]], '/walls/1/door'], [[{ ...HALVES[1], low: true }], '/walls/0/low'],
  ] as const) {
    const r = readMap2d({ ...raw, walls });
    assert.equal(r.ok ? null : r.issues[0].path, at);
  }
});

test('an open door is one bar turned aside, a wide one two halves, one at each post', () => {
  assert.deepEqual(openLeaves({ a: [0, 0], b: [1.5, 0] }), [{ a: [0, 0], b: [0, 1.5] }]);
  assert.deepEqual(openLeaves({ a: [0, 0], b: [3, 0] }), [{ a: [0, 0], b: [0, 1.5] }, { a: [3, 0], b: [3, 1.5] }]);
});

test('walls along one line are joined whatever pieces they are in: a wall drawn whole and one with a secret door read the same', () => {
  const whole = joined([{ a: [0, 0], b: [8, 0] }, { a: [8, 0], b: [8, 5] }]);
  assert.deepEqual(whole, [{ a: [0, 0], b: [8, 0] }, { a: [8, 0], b: [8, 5] }]);
  assert.deepEqual(joined([{ a: [8, 5], b: [8, 0] }, { a: [4, 0], b: [8, 0] }, { a: [3, 0], b: [0, 0] }, { a: [3, 0], b: [4, 0] }]), whole);
  assert.equal(joined([{ a: [0, 0], b: [3, 0] }, { a: [4, 0], b: [8, 0] }]).length, 2, 'a doorway stays');
  assert.equal(joined([{ a: [0, 0], b: [3, 0] }, { a: [0, 0.1], b: [3, 0.1] }]).length, 2, 'a wall beside it is another');
  assert.deepEqual(joined([{ a: [0, 0], b: [3, 3] }, { a: [5, 5], b: [2.999, 3] }]), [{ a: [0, 0], b: [5, 5] }]);
});

test('of a wall the known pieces are those beside the known map, on either side', () => {
  const wall = { a: [0, 5], b: [10, 5] } as { a: Vec2; b: Vec2 };
  assert.deepEqual(knownPieces(wall, 0.25, () => false), []);
  assert.deepEqual(knownPieces(wall, 0.25, () => true), [wall]);
  assert.deepEqual(knownPieces(wall, 0.25, (x, z) => x < 4 && z < 5), [{ a: [0, 5], b: [4, 5] }], 'seen from the north side alone');
  assert.deepEqual(knownPieces(wall, 0.25, (x) => x < 2 || x > 8).map((p) => [p.a[0], p.b[0]]), [[0, 2], [8, 10]]);
  assert.deepEqual(knownPieces(wall, 0.25, (x) => x < 0.25), [], 'one look at its end alone is no piece');
});
