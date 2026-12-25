import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec2 } from '../../shared/model.ts';
import { common, litArea, softRuns } from '../../shared/walls.ts';
import type { Area, Seg } from '../../shared/walls.ts';
import { FADE, hardEdges, roundSeen, softness } from './soft.ts';

const W = 30, H = 20;
const of = (...list: Area[]) => {
  const s = softness(list.map((a) => a.pts), list.map((a) => softRuns(a.soft)), W, H);
  return (x: number, z: number): number => s.clear[Math.floor(z * s.px) * s.cols + Math.floor(x * s.px)] / 255;
};
const EYE: Vec2 = [10, 10];

test('the light falls away to nothing at its end, and stands clear within', () => {
  const at = of(litArea([], EYE, W, H, 5));
  assert.equal(at(10, 10), 1);
  assert.equal(at(15 - FADE - 0.3, 10), 1);
  assert.ok(at(14.5, 10) > 0.3 && at(14.5, 10) < 0.7, String(at(14.5, 10)));
  assert.ok(at(14.9, 10) < 0.1, 'level at the very end');
  assert.equal(at(15.2, 10), 0, 'nothing goes on past it');
});

test('at a wall and at the edge of the map it stays clear to the last, and a little past it', () => {
  const wall: Seg[] = [{ ax: 12, az: 0, bx: 12, bz: 20 }];
  const at = of(litArea(wall, EYE, W, H, 5));
  assert.ok(at(11.95, 10) === 1 && at(12.1, 10) === 1);
  assert.equal(at(12.6, 10), 0);
  assert.equal(of(litArea([], [1, 10], W, H, 5))(0.05, 10), 1);
});

test('where the light of another reaches, nothing is dimmed between the two', () => {
  const [eye, lamp] = [litArea([], EYE, W, H, 5), litArea([], [16, 10], W, H, 5)];
  const at = of(eye, common(litArea([], EYE, W, H), lamp)[0]);
  assert.equal(at(14.9, 10), 1);
  assert.equal(at(11.2, 10), 1);
  assert.ok(at(20.9, 10) < 0.5);
});

test('a wall that a lamp lights stays clear past it where the ring of the eye ends at the same wall', () => {
  const wall: Seg[] = [{ ax: 0, az: 14, bx: 30, bz: 14 }];
  const eye = litArea(wall, EYE, W, H);
  const at = of(litArea(wall, EYE, W, H, 5), ...common(eye, litArea(wall, [10, 8], W, H, 12)));
  for (let x = 6; x <= 14; x += 0.25) assert.equal(at(x, 14.15), 1, `past the wall at ${x}`);
  const alone = of(litArea(wall, EYE, W, H, 5));
  assert.equal(alone(13.3, 14.15), 0, 'without the lamp nothing goes on past the end of the ring');
});

test('the edges by the walls: all of an area by day, the runs between the ends of the light in the dark', () => {
  const square: Vec2[] = [[0, 0], [4, 0], [4, 4], [0, 4]];
  assert.deepEqual(hardEdges(square, []), [[...square, [0, 0]]]);
  assert.deepEqual(hardEdges(square, [1, 1]), [[[4, 4], [0, 4], [0, 0], [4, 0]]]);
  assert.deepEqual(hardEdges(square, [3, 1, 1, 1]), [[[0, 0], [4, 0]], [[4, 4], [0, 4]]]);
  assert.deepEqual(hardEdges(square, [0, 4]), []);
});

test('every area turns the same way: drawn as one path, what two of them share is not cut out', () => {
  const wall: Seg[] = [{ ax: 12, az: 4, bx: 13, bz: 11 }, { ax: 8, az: 12, bx: 11, bz: 12 }];
  const way = (pts: readonly Vec2[]): boolean => pts.reduce((n, [x, z], i) => n + x * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * z, 0) > 0;
  const eye = litArea(wall, EYE, W, H);
  const list = [eye, litArea(wall, EYE, W, H, 4), ...common(eye, litArea(wall, [15, 12], W, H, 6)), ...common(eye, litArea(wall, [9, 14], W, H, 6))];
  assert.ok(list.length > 4);
  assert.equal(new Set(list.map((a) => way(a.pts))).size, 1);
});

test('a large map keeps to a small picture, worked out in good time', () => {
  const lamps = Array.from({ length: 160 }, (_, i) => litArea([], [5 + (i % 16) * 7, 5 + Math.floor(i / 16) * 7], 120, 90, 9));
  // the best of some: a machine busy with other tests says nothing about this
  let best = Infinity;
  for (let i = 0; i < 5 && best >= 500; i++) {
    const from = performance.now();
    const s = softness(lamps.map((a) => a.pts), lamps.map((a) => softRuns(a.soft)), 120, 90);
    best = Math.min(best, performance.now() - from);
    assert.ok(s.cols * s.rows < 410_000);
  }
  assert.ok(best < 1000, `${best} ms`);
});

test('what was seen before keeps its place with a rounded outline, whole to the edge of the map', () => {
  const [cols, rows] = [40, 30];
  const at = (of: (col: number, row: number) => boolean) => {
    const out = roundSeen((i) => of(i % cols, Math.floor(i / cols)), cols, rows);
    return (col: number, row: number): number => out[row * cols + col];
  };
  const half = at((col) => col < 20);
  assert.ok(half(19, 15) > 200 && half(20, 15) < 55, `${half(19, 15)} ${half(20, 15)}`);
  assert.deepEqual([half(17, 15), half(22, 15), half(0, 0), half(0, 29)], [255, 0, 255, 255]);
  // along a slope the cells beside it go gently, no two neighbours from nothing to all
  const slope = at((col, row) => col < row);
  for (let row = 5; row < 25; row++) assert.ok(slope(row, row) - slope(row + 1, row) < 200 && slope(row, row) > 0);
  assert.equal(at(() => false)(3, 3), 0);
});
