import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBox, barsOf, noBoxes } from './boxes.ts';

const STYLE = { thick: 0.2, high: 1, past: 0.1, side: [1, 0, 0], top: [0, 1, 0] } as const;

test('every face of a wall looks away from it, whichever way the wall is drawn', () => {
  for (const [a, b] of [[[1, 1], [4, 1]], [[4, 1], [1, 1]], [[2, 5], [2, 1]], [[0, 0], [3, 2]]] as Array<[[number, number], [number, number]]>) {
    const g = noBoxes();
    addBox(g, { a, b }, STYLE);
    assert.equal(g.index.length, 30);
    const mid = [(a[0] + b[0]) / 2, 0.5, (a[1] + b[1]) / 2];
    for (let t = 0; t < g.index.length; t += 3) {
      const [p, q, r] = [0, 1, 2].map((k) => g.position.slice(g.index[t + k] * 3, g.index[t + k] * 3 + 3));
      const u = q.map((v, i) => v - p[i]);
      const v = r.map((w, i) => w - p[i]);
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const n = g.normal.slice(g.index[t] * 3, g.index[t] * 3 + 3);
      assert.ok(cross.reduce((s, c, i) => s + c * n[i], 0) > 0, 'the corners go against the clock');
      assert.ok(n.reduce((s, c, i) => s + c * (p[i] - mid[i]), 0) > 0, 'the normal looks away from the middle');
    }
  }
});

test('a wall reaches past its ends and stands on the floor; its sides read the floor before them', () => {
  const g = noBoxes();
  addBox(g, { a: [1, 1], b: [3, 1] }, STYLE);
  const xs = g.position.filter((_, i) => i % 3 === 0);
  const ys = g.position.filter((_, i) => i % 3 === 1);
  assert.ok(Math.abs(Math.min(...xs) - 0.9) < 1e-9 && Math.abs(Math.max(...xs) - 3.1) < 1e-9);
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [0, 1]);
  for (let i = 0; i < 4; i++) {
    const nz = g.normal[i * 3 + 2];
    assert.ok(Math.abs(g.near[i * 4 + 1] - 1 - nz * 0.4) < 1e-9);
  }
});

test('a wall of no length adds nothing; a flat list is read by fours', () => {
  const g = noBoxes();
  addBox(g, { a: [1, 1], b: [1, 1] }, STYLE);
  assert.equal(g.index.length, 0);
  assert.deepEqual(barsOf([1, 2, 3, 4, 5, 6, 7, 8]), [{ a: [1, 2], b: [3, 4] }, { a: [5, 6], b: [7, 8] }]);
});

test('a box over a doorway has an underside that looks down', () => {
  const g = noBoxes();
  addBox(g, { a: [1, 1], b: [3, 1] }, { ...STYLE, from: 0.8 });
  assert.equal(g.index.length, 36);
  const ys = g.position.filter((_, i) => i % 3 === 1);
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [0.8, 1]);
  const [p, q, r] = g.index.slice(-6, -3).map((i) => g.position.slice(i * 3, i * 3 + 3));
  const up = (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]);
  assert.ok(up < 0, 'the corners go against the clock as seen from below');
  assert.deepEqual(g.normal.slice(-3), [0, -1, 0]);
});
