import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRulerPath, rulerLines, rulerOn, rulerPoint } from './ruler.ts';

const grid = { step: 1.5, offset: [0, 0] as [number, number], show: true, snap: true };

test('a path is read in metres, feet and cells by one rule of diagonals', () => {
  assert.deepEqual(rulerLines([[0, 0]], false, 1.5), []);
  const lines = rulerLines([[0.75, 0.75], [3.75, 0.75], [3.75, 3.75]], true, 1.5);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Путь: 6,0 м \(19,7 фт\) · 4 кл\.$/);
  assert.match(lines[1], /^последний отрезок 3,0 м/);
  assert.equal(rulerLines([[0.75, 0.75], [3.75, 0.75], [3.75, 0.75]], false, 1.5).length, 1, 'the pointer still on the last point');
  const six = [[0.75, 0.75], [9.75, 9.75]] as Array<[number, number]>;
  assert.deepEqual((['straight', 'one', 'alternate'] as const).map((rule) => rulerLines(six, false, 1.5, rule)[0]),
    ['12,7 м (41,8 фт) · 8,5 кл.', '9,0 м (29,5 фт) · 6 кл.', '13,5 м (44,3 фт) · 9 кл.']);
});

test('a figurine standing high at an end of the path adds the difference of height by the rule of diagonals', () => {
  // six cells along the map to a figurine 30 feet (six cells of 1,5 m) up
  const path = [[0.75, 0.75], [9.75, 0.75]] as Array<[number, number]>;
  const up = (p: readonly [number, number]): number => (p[0] > 9 ? 6 * 1.5 : 0);
  assert.deepEqual(rulerLines(path, true, 1.5, 'alternate', up), ['Путь: 13,5 м (44,3 фт) · 9 кл.', 'с разницей высот 9,0 м (29,5 фт)']);
  assert.deepEqual(rulerLines(path, true, 1.5, 'one', up)[0], 'Путь: 9,0 м (29,5 фт) · 6 кл.');
  assert.equal(rulerLines(path, true, 1.5, 'straight', up)[0], 'Путь: 12,7 м (41,8 фт) · 8,5 кл.');
  assert.deepEqual(rulerLines(path, true, 1.5, 'alternate', () => 4.5), ['Путь: 9,0 м (29,5 фт) · 6 кл.'], 'both ends as high: the map alone');
  const legs = rulerLines([[0.75, 0.75], [3.75, 0.75], [9.75, 0.75]], false, 1.5, 'alternate', up);
  assert.deepEqual(legs.slice(1), ['последний отрезок 12,0 м (39,4 фт)', 'с разницей высот 9,0 м (29,5 фт)'], 'the last leg climbs too: four cells and six up');
});

test('a pointer on a figurine that stands off the cells measures to the figurine; on one that stands in its cell, to the cell', () => {
  const at = (x: number, z: number, r: number) => (px: number, pz: number) => (Math.hypot(px - x, pz - z) <= r ? { id: 'f', p: [x, z] as [number, number], lift: 9 } : null);
  const point = (px: number, pz: number, figure: ReturnType<typeof at>) => rulerOn(px, pz, rulerPoint(px, pz, grid, 30, 45, false), figure);
  assert.deepEqual(point(1.6, 0.75, at(1.4, 0.75, 0.6)), [1.4, 0.75], 'the cell beside it is not where it stands');
  assert.deepEqual(point(0.9, 0.8, at(0.75, 0.75, 0.6)), [0.75, 0.75]);
  assert.deepEqual(point(2, 2, at(1.5, 1.5, 1.4)), [2.25, 2.25], 'a large one: the cell of it that was clicked');
  assert.deepEqual(point(6, 6, at(1.5, 1.5, 1.4)), [6.75, 6.75], 'off it: the cells alone');
});

test('a point lands on a cell middle unless Alt; a click on the last point ends the path', () => {
  assert.deepEqual(rulerPoint(1.1, 2.0, grid, 30, 45, false), [0.75, 2.25]);
  assert.deepEqual(rulerPoint(1.1, 2.0, grid, 30, 45, true), [1.1, 2.0]);
  const r = createRulerPath();
  r.click([0.75, 0.75], false);
  r.click([3.75, 0.75], false);
  assert.equal(r.points().length, 2);
  r.click([3.75, 0.75], true);
  assert.equal(r.done(), true);
  assert.equal(r.cursor(), null);
  r.click([9.75, 9.75], false);
  assert.equal(r.done(), false);
  assert.deepEqual(r.points(), [[9.75, 9.75]]);
  assert.equal(r.back(), true);
  assert.equal(r.clear(), false);
});

test('a double click on the last point ends the path once; a click there later starts anew', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const r = createRulerPath();
  r.click([0.75, 0.75], false);
  r.click([3.75, 0.75], false);
  now += 3000;
  r.click([3.75, 0.75], true);
  now += 200;
  r.click([3.75, 0.75], true);
  assert.equal(r.done(), true, 'the second press of the double click wiped the path');
  assert.equal(r.points().length, 2);
  now += 3000;
  r.click([3.75, 0.75], true);
  assert.deepEqual([r.done(), r.points()], [false, [[3.75, 0.75]]]);
});
