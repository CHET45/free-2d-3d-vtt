import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRulerPath, rulerLines, rulerPoint } from './ruler.ts';

const grid = { step: 1.5, offset: [0, 0] as [number, number], show: true, snap: true };

test('a path is read in metres, feet and cells by one rule of diagonals', () => {
  assert.deepEqual(rulerLines([[0, 0]], false, 1.5), []);
  const lines = rulerLines([[0.75, 0.75], [3.75, 0.75], [3.75, 3.75]], true, 1.5);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Путь: 6,0 м \(19,7 фт\) · 4 кл\.$/);
  assert.match(lines[1], /^последний отрезок 3,0 м/);
  const six = [[0.75, 0.75], [9.75, 9.75]] as Array<[number, number]>;
  assert.deepEqual((['straight', 'one', 'alternate'] as const).map((rule) => rulerLines(six, false, 1.5, rule)[0]),
    ['12,7 м (41,8 фт) · 8,5 кл.', '9,0 м (29,5 фт) · 6 кл.', '13,5 м (44,3 фт) · 9 кл.']);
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
