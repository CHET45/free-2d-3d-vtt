import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../../shared/limits.ts';
import type { Vec2 } from '../../shared/model.ts';
import { BRUSH_MAX, BRUSH_MIN, brushStep, polygonClick } from './draft.ts';
import { strokeStep, THIN_MAX, thinStroke } from '../../shared/stroke.ts';

const nearTo = (q: Vec2) => (a: Vec2) => Math.hypot(a[0] - q[0], a[1] - q[1]) < 0.1;

test('a polygon grows by its clicks and closes on its first corner or by a double click', () => {
  let pts: Vec2[] = [];
  for (const p of [[0, 0], [4, 0], [4, 4]] as Vec2[]) {
    const r = polygonClick(pts, p, nearTo(p));
    assert.equal(r.done, false);
    pts = r.points;
  }
  assert.equal(pts.length, 3);
  assert.deepEqual(polygonClick(pts, [0, 0.05], nearTo([0, 0.05])), { points: pts, done: true });
  // the second click of a double click lands on the last corner
  assert.equal(polygonClick(pts, [4, 4], nearTo([4, 4])).done, true);
});

test('a double click before three corners adds nothing and does not close', () => {
  const r = polygonClick([[0, 0], [4, 0]], [4, 0], nearTo([4, 0]));
  assert.deepEqual(r, { points: [[0, 0], [4, 0]], done: false });
});

test('the brush keeps a point only a share of its radius from the last one', () => {
  const pts: Vec2[] = [];
  assert.equal(strokeStep(pts, [0, 0], 1), true);
  assert.equal(strokeStep(pts, [0.1, 0], 1), false);
  assert.equal(strokeStep(pts, [0.3, 0], 1), true);
  assert.equal(pts.length, 2);
});

/** How far a point lies from a polyline. */
function strayOf(p: Vec2, line: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i];
    const dx = line[i + 1][0] - ax;
    const dz = line[i + 1][1] - az;
    const len2 = dx * dx + dz * dz;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / len2));
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - az - t * dz));
  }
  return best;
}

test('a long wiggly stroke goes as several actions in a row, each within the limit, its ends kept', () => {
  // a zigzag of 6000 sharp corners: none may go within a quarter of the brush
  const raw: Vec2[] = Array.from({ length: 6_000 }, (_, i) => [i * 0.5, i % 2 ? 2 : 0]);
  const parts = thinStroke(raw, 1);
  assert.equal(parts.length, 4);
  assert.ok(parts.length > 1, `${parts.length}`);
  for (const part of parts) assert.ok(part.length >= 2 && part.length <= LIMITS.maskActionPoints, `${part.length}`);
  // each part starts where the last one ended: the stroke has no gap
  for (let i = 1; i < parts.length; i++) assert.deepEqual(parts[i][0], parts[i - 1][parts[i - 1].length - 1]);
  assert.deepEqual(parts[0][0], [0, 0]);
  const last = raw[raw.length - 1];
  const end = parts[parts.length - 1];
  assert.deepEqual(end[end.length - 1], [Math.round(last[0] * 1000) / 1000, Math.round(last[1] * 1000) / 1000]);
});

test('the stroke sent strays from the one drawn by at most a quarter of the brush, however long it is', () => {
  const r = 1;
  const wiggle: Vec2[] = Array.from({ length: 12_000 }, (_, i) => [i * 0.01, Math.sin(i * 0.37) * 3]);
  const zigzag: Vec2[] = Array.from({ length: 6_000 }, (_, i) => [i * 0.5, i % 2 ? 2 : 0]);
  for (const raw of [wiggle, zigzag]) {
    const line = thinStroke(raw, r).flat();
    const worst = raw.reduce((m, p) => Math.max(m, strayOf(p, line)), 0);
    assert.ok(worst <= r * THIN_MAX + 0.001, `${worst}`);
  }
});

test('a stroke that fits one action stays one action', () => {
  const raw: Vec2[] = Array.from({ length: 3_000 }, (_, i) => [i * 0.01, Math.sin(i * 0.05)]);
  const parts = thinStroke(raw, 1);
  assert.equal(parts.length, 1);
  assert.ok(parts[0].length <= LIMITS.maskActionPoints);
});

test('a straight stroke thins to its two ends; one point stays one point', () => {
  const line: Vec2[] = Array.from({ length: 50 }, (_, i) => [i * 0.1, 2]);
  assert.deepEqual(thinStroke(line, 0.5), [[[0, 2], [4.9, 2]]]);
  assert.deepEqual(thinStroke([[1.23456, 2]], 0.5), [[[1.235, 2]]]);
});

test('the wheel grows and shrinks the brush within its limits', () => {
  assert.ok(brushStep(1.5, true) > 1.5);
  assert.ok(brushStep(1.5, false) < 1.5);
  assert.equal(brushStep(BRUSH_MAX, true), BRUSH_MAX);
  assert.equal(brushStep(BRUSH_MIN, false), BRUSH_MIN);
  // small sizes still move by a step
  assert.equal(brushStep(0.25, true), 0.5);
});
