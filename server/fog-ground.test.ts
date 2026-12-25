// What the fog says of the spots of a line: the cells under them, a gap in the floor, a line in the air, and what a long
// line may cost. The rule at the table over real sockets: fog-players.test.ts.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SightGrid } from '../shared/sight/grid.ts';
import { gridId } from '../shared/sight/grid.ts';
import { createGround, knownSpots, PER_SPOT } from './fog-ground.ts';

/** Floors facing up of half-metre voxels, at the layers `at`, where `has` says so; the centre of a cell in its middle. */
function floors(dims: [number, number, number], at: readonly number[], has: (ix: number, iz: number) => boolean = () => true) {
  const g: SightGrid = { size: 0.5, shift: 0.25, min: [0, 0, 0], dims };
  const cells: Array<{ side: number; c: [number, number, number] }> = [];
  for (const iy of at) for (let iz = 0; iz < dims[2]; iz++) for (let ix = 0; ix < dims[0]; ix++) if (has(ix, iz)) cells.push({ side: gridId(g, ix, iy, iz, 2), c: [ix, iy, iz] });
  cells.sort((a, b) => a.side - b.side);
  const mid = (i: number): number => (i + 0.25) * 500;
  const centres = Int32Array.from(cells.flatMap(({ c: [x, y, z] }) => [mid(x), y * 500, mid(z)]));
  return { ground: createGround('t', g, Uint32Array.from(cells, (c) => c.side), centres), cells };
}
type Floors = ReturnType<typeof floors>;

/** The spots every 20 cm along x at a height, and which of them are explored; `seen`: whether the cell of a column is. */
function along(f: Floors, to: number, y: number, seen: (ix: number) => boolean): string {
  const spots = Array.from({ length: Math.round(to / 0.2) }, (_, i) => i * 0.2 + 0.1);
  const cells = new Int32Array(spots.length * PER_SPOT);
  spots.forEach((x, i) => f.ground.cells([x, y, 1], cells, i * PER_SPOT));
  const bits = new Uint8Array(Math.ceil(f.cells.length / 8));
  f.cells.forEach(({ c }, i) => { if (seen(c[0])) bits[i >> 3] |= 1 << (i & 7); });
  return [...knownSpots(bits, cells)].join('');
}

describe('the spots of a line under the fog of war', () => {
  test('a line in the air, with no cell near, is explored nowhere', () => {
    const f = floors([20, 40, 4], [0]);
    assert.match(along(f, 9, 12, () => true), /^0+$/);
    assert.match(along(f, 9, 0, () => true), /^1+$/, 'the floor itself');
    assert.match(along(f, 9, 5, () => true), /^1+$/, 'a floor up to six metres under it');
  });

  test('over a gap in the floor a line goes on between two explored spots, and on no other way', () => {
    // nothing from 5 m to 10 m
    const f = floors([40, 4, 4], [0], (ix) => ix < 10 || ix >= 20);
    assert.match(along(f, 19, 0, () => true), /^1+$/);
    assert.match(along(f, 19, 0, (ix) => ix < 10), /^1+0+$/, 'the other side is unknown: it ends by the edge');
    const near = along(f, 19, 0, (ix) => ix < 10).indexOf('0') * 0.2;
    assert.ok(near > 4.5 && near < 7, String(near));
    assert.match(along(f, 9, 0, (ix) => ix < 10), /^1+0+$/, 'a line that ends over the gap');
    assert.match(along(f, 19, 0, () => false), /^0+$/);
  });

  test('what a whole drawing asks costs little wherever it hangs: on the floor, over it, under a ceiling, in the air', () => {
    const f = floors([400, 48, 400], [0, 40]);
    const out = new Int32Array(PER_SPOT);
    for (const y of [0, 1.4, 10, 19.2]) {
      const t = performance.now();
      for (let i = 0; i < 40_000; i++) f.ground.cells([5 + (i % 950) * 0.2, y, 5 + i * 0.001], out, 0);
      const ms = performance.now() - t;
      assert.ok(ms < 3_000, `${y} m: ${Math.round(ms)} ms`);
    }
  });
});
