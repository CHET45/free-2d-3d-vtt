import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foreignFace, offFaces, opensUp, partRows, type Disc, type PartBox, type PartRow, type RowStood } from './lasting-rows.ts';

test('the details of a chip in the lower half open above it, clear of the bottom panel', () => {
  assert.equal(opensUp(621, 768), true);
  assert.equal(opensUp(200, 768), false);
  assert.equal(opensUp(NaN, 768), false, 'a row not placed yet opens below');
  assert.equal(opensUp(500, 0), false, 'an unmeasured layer opens below');
});

/** Rows of chips 16 px high under figurines in cells of 50 px, their sides «x,y». */
const row = (id: string, x: number, w: number, y = 40): PartRow => ({ id, x, y, w, h: 16 });
const parted = (rows: PartRow[], taken: PartBox[] = []): string =>
  [...partRows(rows, taken)].map(([id, [x, y]]) => `${id}:${Math.round(x)},${Math.round(y)}`).sort().join(' ');

test('rows of chips apart from each other stay under their figurines', () => {
  assert.equal(parted([row('a', 100, 80), row('b', 200, 80)]), 'a:100,40 b:200,40');
});

test('a row that would lie on a neighbour\'s steps aside while it stays under its own figurine, else goes a line lower', () => {
  assert.equal(parted([row('a', 100, 60), row('b', 150, 90)]), 'a:100,40 b:177,40', 'aside by less than half of itself');
  assert.equal(parted([row('a', 100, 80), row('b', 150, 80), row('c', 200, 80)]), 'a:100,40 b:182,40 c:200,58', 'the third has no room beside');
  assert.equal(parted([row('a', 100, 80), row('b', 100, 80)]), 'a:100,40 b:100,58', 'two on one spot');
});

test('a row clears the plate that stands under its figurine, and a neighbour\'s row clears that plate too', () => {
  const name = { id: 'a', x: 70, y: 44, w: 60, h: 26 };
  assert.equal(parted([row('a', 100, 56)], [name]), 'a:100,72');
  assert.equal(parted([row('a', 100, 56), row('b', 150, 80)], [name]), 'a:100,72 b:172,40');
});

test('the order of the rows does not matter, and a crowd ends somewhere', () => {
  const rows = [row('a', 100, 80), row('b', 150, 80), row('c', 200, 80)];
  assert.equal(parted([...rows].reverse()), parted(rows));
  const crowd = Array.from({ length: 30 }, (_, i) => row(`t${i}`, 100, 80));
  assert.equal(partRows(crowd, []).size, 30);
});

/** A heap of 5 by 5 in cells of 50 px, discs of 22 px, rows of one to three chips. */
const heap = (walks: Record<string, [number, number]> = {}): PartRow[] => Array.from({ length: 25 }, (_, i) => {
  const [dx, dy] = walks[`t${i}`] ?? [0, 0];
  return { id: `t${i}`, x: 100 + (i % 5) * 50 + dx, y: 100 + Math.floor(i / 5) * 50 + dy, w: 38 + (i * 7 % 3) * 41, h: 18, r: 22 };
});

test('in a heap no row goes under another figurine: aside by the radius of its own at most, down by one line', () => {
  const rows = heap();
  const out = partRows(rows, []);
  let moved = 0;
  for (const s of rows) {
    const [x, y] = out.get(s.id)!;
    assert.ok(Math.abs(x - s.x) <= 22 && y - s.y <= 20 && y >= s.y, `${s.id}: ${x - s.x}, ${y - s.y}`);
    if (x !== s.x || y !== s.y) moved++;
  }
  assert.ok(moved > 5);
});

test('one figurine that walks through a heap moves no other\'s row, and the map moved takes them all along', () => {
  const stood = new Map<string, RowStood>();
  const off = (rows: PartRow[], out: Map<string, [number, number]>): Map<string, string> =>
    new Map(rows.map((s) => [s.id, out.get(s.id)!.map((v, i) => Math.round(v - (i === 0 ? s.x : s.y))).join()]));
  const first = heap({ t0: [-60, -60] });
  const before = off(first, partRows(first, [], stood));
  for (let i = 0; i <= 300; i++) {
    const rows = heap({ t0: [i - 60, i * 0.7 - 60] }).map((s) => ({ ...s, x: s.x + i * 2 }));
    const now = off(rows, partRows(rows, [], stood));
    for (const [id, at] of now) if (id !== 't0') assert.equal(at, before.get(id), `${id} on frame ${i}`);
  }
});

test('a row that stepped aside goes back under its figurine when the neighbour is gone', () => {
  const stood = new Map<string, RowStood>();
  const [a, b] = [row('a', 100, 60), row('b', 150, 90)];
  partRows([a, b], [], stood);
  assert.deepEqual(partRows([a, b], [], stood).get('b'), [177, 40]);
  assert.deepEqual(partRows([b], [], stood).get('b'), [150, 40]);
});

test('a row begins higher by what it would lie on the face a cell below, and no higher than the edge of its own disc', () => {
  const disc = (id: string, x: number, y: number, r: number): Disc => ({ id, x, y, r });
  const at = (y: number, r: number): PartRow => ({ id: 'a', x: 0, y, w: 80, h: 18, r });
  // a cell of 100 px: the row at 50..68, the head below begins at 56
  assert.equal(offFaces(at(50, 44), disc('a', 0, 0, 44), [disc('a', 0, 0, 44), disc('b', 0, 100, 44)]), 12);
  assert.equal(offFaces(at(50, 44), disc('a', 0, 0, 44), [disc('b', 100, 100, 44)]), 0, 'a neighbour of the corner is clear');
  assert.equal(offFaces(at(50, 44), disc('a', 0, 0, 44), [disc('b', 0, -100, 44)]), 0, 'who stands higher is no matter');
  // a neighbour that comes from the side or from below lifts it evenly
  for (const way of [(i: number) => disc('b', 100 - i, 100, 44), (i: number) => disc('b', 0, 130 - i, 44)]) {
    let was = offFaces(at(50, 44), disc('a', 0, 0, 44), [way(0)]);
    for (let i = 0; i <= 129; i++) {
      const up = offFaces(at(50, 44), disc('a', 0, 0, 44), [way(i)]);
      assert.ok(Math.abs(up - was) < 12 && up <= 21.5, `${i}: ${was} to ${up}`);
      was = up;
    }
  }
});

test('a row goes past the name under a neighbour into the free cell on the other side, but never nearer to another figurine', () => {
  // two side by side in cells of 50 px, the name of the left one under him
  const [a, b] = [{ id: 'a', x: 0, y: 0, r: 22 }, { id: 'b', x: 50, y: 0, r: 22 }];
  const name = { id: 'a', x: -30, y: 32, w: 60, h: 26 };
  const mine: PartRow = { id: 'b', x: 50, y: 28, w: 136, h: 18, r: 22 };
  assert.deepEqual(partRows([mine], [name], undefined, [a, b]).get('b'), [100, 28]);
  assert.deepEqual(partRows([mine], [name], undefined, [a, b, { id: 'c', x: 100, y: 0, r: 22 }]).get('b'), [50, 28], 'over the name, not under the third');
  assert.deepEqual(partRows([mine], [name]).get('b'), [50, 28]);
});

test('a press falls on another\'s disc, unless the chip\'s own figurine is there too', () => {
  const discs = [{ id: 'a', x: 0, y: 0, r: 22 }, { id: 'b', x: 0, y: 40, r: 22 }];
  assert.equal(foreignFace(discs, 'a', 0, 40), 'b');
  assert.equal(foreignFace(discs, 'a', 0, 20), null, 'on both');
  assert.equal(foreignFace(discs, 'a', 40, 20), null);
});
