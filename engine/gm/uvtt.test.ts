// The Universal VTT reader, on a real export of Dungeondraft (fixtures/vtt/).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { MapWall } from '../../shared/map2d.ts';
import { isVtt, readVtt, vttSummary, type VttMap } from './uvtt.ts';

const SAMPLE = readFileSync(new URL('../../fixtures/vtt/sample.dd2vtt', import.meta.url), 'utf8');
const read = (text: string, step = 1.5): VttMap => {
  const r = readVtt(text, step);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.value;
};
const has = (walls: readonly MapWall[], a: number[], b: number[]): boolean =>
  walls.some((w) => [[w.a, w.b], [w.b, w.a]].some(([p, q]) => Math.hypot(p[0] - a[0], p[1] - a[1]) < 0.01 && Math.hypot(q[0] - b[0], q[1] - b[1]) < 0.01));

test('the real export: walls counted from its origin, a door in its gap, an opening left open', () => {
  for (const step of [1.5, 1]) {
    const m = read(SAMPLE, step);
    const at = (x: number, y: number): number[] => [x * step, y * step];
    assert.deepEqual(m.cells, [10, 10]);
    // the outer wall runs from cell 3,2 to 11,10 of the file, whose corner is at 2,1
    for (const [a, b] of [[[9, 9], [1, 9]], [[1, 9], [1, 1]], [[1, 1], [9, 1]], [[9, 1], [9, 9]], [[5, 1], [5, 1.5]], [[5, 2.5], [5, 7.619]]]) assert.ok(has(m.walls, at(a[0], a[1]), at(b[0], b[1])), `${a} – ${b}`);
    const doors = m.walls.filter((w) => w.door !== undefined);
    assert.equal(doors.length, 1);
    assert.ok(has(doors, at(5, 1.5), at(5, 2.5)));
    assert.equal(m.openings, 1);
    assert.equal(m.bare, false);
    // the bush of 60 points keeps its outline with fewer
    const bush = m.walls.length - 1 - 7;
    assert.ok(bush >= 3 && bush < 30, `${bush} pieces`);
    for (const w of m.walls) for (const n of [...w.a, ...w.b]) assert.ok(n >= 0 && n <= 10 * step);
  }
  assert.match(vttSummary(read(SAMPLE)), /^Из файла: 10 × 10 клеток, \d+ \S+, 1 дверь\. Окон и проёмов без двери: 1/);
});

const file = (over: object): string => JSON.stringify({ resolution: { map_size: { x: 40, y: 40 } }, ...over });
const line = (...p: number[][]): object[] => p.map(([x, y]) => ({ x, y }));

test('a wall drawn across a door is cut by it; the same wall twice is one; points in a row are one wall', () => {
  const m = read(file({
    line_of_sight: [line([1, 1], [2, 1], [3, 1], [9, 1]), line([9, 1], [1, 1])],
    portals: [{ bounds: line([4, 1], [5, 1]), closed: true }],
  }), 1);
  assert.deepEqual(m.walls.map(({ a, b, door }) => [a, b, door !== undefined]), [[[1, 1], [4, 1], false], [[5, 1], [9, 1], false], [[4, 1], [5, 1], true]]);
});

test('a door the file puts a little aside of its wall stands on the ends of it; one farther off stays where it is', () => {
  const room = line([4, 1], [1, 1], [1, 5], [8, 5], [8, 1], [5, 1]);
  const doorOf = (...ends: number[][]) => {
    const { a, b } = read(file({ line_of_sight: [room], portals: [{ bounds: line(...ends), closed: true }] })).walls.find((w) => w.door !== undefined)!;
    return [a, b];
  };
  assert.deepEqual(doorOf([4.03, 1.03], [4.97, 0.98]), [[6, 1.5], [7.5, 1.5]]);
  assert.deepEqual(doorOf([4.2, 1.2], [4.8, 1.2]), [[6.3, 1.8], [7.2, 1.8]]);
});

test('a door along a wall that goes on under it stays on that wall and cuts it, also where another wall ends beside it', () => {
  const m = read(file({
    line_of_sight: [line([1, 5], [4.5, 5], [9, 5]), line([4, 5.03], [4, 9])],
    portals: [{ bounds: line([4, 5], [5, 5]), closed: true }],
  }));
  assert.ok(has(m.walls.filter((w) => w.door !== undefined), [6, 7.5], [7.5, 7.5]));
  assert.ok(has(m.walls, [1.5, 7.5], [6, 7.5]) && has(m.walls, [7.5, 7.5], [13.5, 7.5]), 'the wall is open where the door is');
});

test('too many walls: the things go first, then the file is refused in words', () => {
  const comb = (n: number, x0: number): object[][] => Array.from({ length: n }, (_, i) => line([x0 + (i % 30) * 0.5, 1 + Math.floor(i / 30)], [x0 + (i % 30) * 0.5, 1.5 + Math.floor(i / 30)]));
  const m = read(file({ line_of_sight: comb(400, 1), objects_line_of_sight: comb(400, 20) }), 1);
  assert.equal(m.walls.length, 400);
  assert.equal(m.bare, true);
  const r = readVtt(file({ line_of_sight: [...comb(400, 1), ...comb(400, 20)] }), 1);
  assert.ok(!r.ok && /больше 600/.test(r.error));
});

test('what is no map, or a map without walls, says so', () => {
  for (const bad of ['', 'x', '[]', 'null', '{}', '{"resolution":{"map_size":{"x":0,"y":5}}}']) {
    const r = readVtt(bad, 1.5);
    assert.ok(!r.ok && /не файл карты/.test(r.error), bad);
  }
  for (const bare of [file({}), file({ line_of_sight: [null, [{}], 5], portals: [null, { bounds: [1] }] })]) {
    const r = readVtt(bare, 1.5);
    assert.ok(!r.ok && /Стен в этом файле нет/.test(r.error));
  }
  assert.ok(isVtt('Карта.DD2VTT') && !isVtt('map.png'));
});

test('the picture is known by its first bytes', () => {
  const walls = { line_of_sight: [line([1, 1], [5, 1])] };
  assert.equal(read(file({ ...walls, image: 'iVBORw0K' })).picture?.type, 'image/png');
  assert.equal(read(file({ ...walls, image: 'data:image/webp;base64,UklGRg' })).picture?.base64, 'UklGRg');
  assert.equal(read(file({ ...walls, image: 'PHN2Zz4=' })).picture, null);
});
