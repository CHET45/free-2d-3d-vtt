import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PartBox } from './lasting-rows.ts';
import { shortRows, type ShortPlace, type ShortRow } from './short-rows.ts';

/** «+4», one name with «+3», two, and all four in two lines, as they are on a screen of 1080 lines. */
const SIZES = [{ w: 50, h: 36 }, { w: 170, h: 36 }, { w: 260, h: 80 }, { w: 300, h: 122 }];
const row = (id: string, x: number, y = 100, sizes = SIZES): ShortRow => ({ id, x, y, r: 44, sizes });
const plate = (id: string, x: number, y: number, w = 110, h = 54): PartBox => ({ id, x: x - w / 2, y, w, h });
const boxes = (rows: ShortRow[], out: Map<string, ShortPlace>): PartBox[] => [...out].map(([id, p]) => {
  const { w, h } = rows.find((r) => r.id === id)!.sizes[p.size];
  return { id, x: p.x - w / 2, y: p.y, w, h };
});
const apart = (all: PartBox[]): boolean => all.every((a, i) => all.every((b, k) => k <= i || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));

test('a row with room shows all it has; it goes under the name of its own figurine', () => {
  assert.deepEqual(shortRows([row('a', 200)], [plate('b', 900, 100)]).get('a'), { x: 200, y: 100, aside: 0, size: 3 });
  assert.deepEqual(shortRows([row('a', 200)], [plate('a', 200, 90)]).get('a'), { x: 200, y: 147, aside: 0, size: 3 });
});

test('three beside each other all say something, and nothing lies on a name or on another row', () => {
  const rows = [row('a', 100), row('b', 180), row('c', 260)];
  const out = shortRows(rows, []);
  assert.deepEqual([...out.keys()].sort(), ['a', 'b', 'c']);
  assert.ok(apart(boxes(rows, out)));
});

test('five in a heap: names and rows are clear of each other, and a row without room is not shown', () => {
  const rows = [row('a', 700, 507), row('b', 765, 530), row('c', 787, 570), row('d', 809, 475), row('e', 850, 512)];
  const plates = [plate('a', 700, 340), plate('n', 780, 505), plate('f', 940, 377, 120, 104)];
  const out = shortRows(rows, plates);
  assert.ok(out.size >= 2 && out.size < 5, String(out.size));
  for (const r of rows) if (out.has(r.id)) assert.ok(Math.abs(out.get(r.id)!.x - r.x) <= 44, 'under its own figurine');
  assert.ok(apart([...boxes(rows, out), ...plates]));
});

test('a longer row leaves the faces of the others alone', () => {
  const next = { id: 'b', x: 300, y: 118, r: 40 };
  assert.equal(shortRows([row('a', 200)], [], [next]).get('a')!.size, 0);
  assert.equal(shortRows([row('b', 300)], [], [next]).get('b')!.size, 3, 'its own is no other');
});

test('a bare number on the face of another is not shown: nobody could tell whose it is; a step to and fro does not make it blink', () => {
  const face = (x: number) => ({ id: 'b', x, y: 118, r: 40 });
  assert.equal(shortRows([row('a', 200)], [], [face(230)]).size, 0);
  let before = shortRows([row('a', 200)], [], [face(262)]);
  const shown = [258, 256, 258, 262].map((x) => (before = shortRows([row('a', 200)], [], [face(x)], before)).size);
  assert.deepEqual(shown, [1, 1, 1, 1]);
  before = shortRows([row('a', 200)], [], [face(250)], before);
  assert.deepEqual([250, 254, 256].map((x) => (before = shortRows([row('a', 200)], [], [face(x)], before)).size), [0, 0, 0]);
});

test('a neighbour that steps to and fro by a little does not make a row blink; a newcomer takes nobody\'s place', () => {
  let before = new Map<string, ShortPlace>();
  const sizes = [98, 102, 97, 103, 100].map((step) => {
    before = shortRows([row('a', 200)], [plate('b', 200 + 85 + 3 + 55 + step - 97, 100)], [], before);
    return before.get('a')!.size;
  });
  assert.equal(new Set(sizes).size, 1, sizes.join());
  const alone = shortRows([row('b', 200)], []);
  const both = shortRows([row('a', 202, 104), row('b', 200)], [], [], alone);
  assert.deepEqual([both.has('a'), both.has('b')], [false, true]);
});
