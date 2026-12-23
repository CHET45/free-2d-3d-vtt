import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clusterOffsets, freeSpot } from './geometry.ts';

const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function closestPair(points, dist) {
  let min = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let k = i + 1; k < points.length; k++) min = Math.min(min, dist(points[i], points[k]));
  }
  return min;
}

test('clusterOffsets gives exactly as many spots as asked', () => {
  for (const n of [0, 1, 2, 7, 8, 12, 19, 20, 40]) assert.equal(clusterOffsets(n, 0.9).length, n, `n = ${n}`);
  assert.deepEqual(clusterOffsets(-3, 0.9), []);
});

test('the first spot is the centre, then come rings of 6, 12 and 18', () => {
  const spots = clusterOffsets(37, 2);
  assert.deepEqual(spots[0], [0, 0]);
  const radius = (p) => Math.hypot(p[0], p[1]);
  for (let i = 1; i <= 6; i++) assert.ok(Math.abs(radius(spots[i]) - 2) < 1e-9, `spot ${i}`);
  for (let i = 7; i <= 18; i++) assert.ok(Math.abs(radius(spots[i]) - 4) < 1e-9, `spot ${i}`);
  for (let i = 19; i <= 36; i++) assert.ok(Math.abs(radius(spots[i]) - 6) < 1e-9, `spot ${i}`);
});

test('no two spots are closer than the spacing', () => {
  for (const spacing of [0.9, 1, 2.5]) {
    const spots = clusterOffsets(127, spacing);
    assert.ok(closestPair(spots, dist2) >= spacing - 1e-9, `spacing ${spacing}`);
  }
});

test('a shorter list is the start of a longer one', () => {
  assert.deepEqual(clusterOffsets(5, 0.9), clusterOffsets(12, 0.9).slice(0, 5));
});

test('freeSpot answers home when nobody stands there', () => {
  const home = [3, 0.2, -4];
  const spot = freeSpot(home, []);
  assert.deepEqual(spot, home);
  assert.notEqual(spot, home, 'a fresh array, so that the caller may change it');
  assert.deepEqual(freeSpot(home, [[10, 0.2, 10]]), home);
});

test('freeSpot keeps the gap to every occupied point', () => {
  const home = [0, 0, 0];
  const occupied = [];
  for (let i = 0; i < 40; i++) {
    const spot = freeSpot(home, occupied);
    for (const p of occupied) assert.ok(dist3(spot, p) >= 0.9 - 1e-9, `figurine ${i}`);
    assert.equal(spot[1], 0);
    occupied.push(spot);
  }
  assert.ok(closestPair(occupied, dist3) >= 0.9 - 1e-9);
  const far = Math.max(...occupied.map((p) => dist3(p, home)));
  assert.ok(far <= 0.9 * 4 + 1e-9, 'forty figurines fit into the centre and four rings');
});

test('freeSpot honours a gap of its own', () => {
  const spot = freeSpot([0, 0, 0], [[0, 0, 0], [1, 0, 0]], 2);
  assert.ok(dist3(spot, [0, 0, 0]) >= 2 - 1e-9);
  assert.ok(dist3(spot, [1, 0, 0]) >= 2 - 1e-9);
});

test('a figurine on another floor does not take the spot', () => {
  assert.deepEqual(freeSpot([0, 0, 0], [[0, 3, 0]]), [0, 0, 0]);
  assert.notDeepEqual(freeSpot([0, 0, 0], [[0, 0.3, 0]]), [0, 0, 0]);
});

test('freeSpot does not change what it was given', () => {
  const home = [1, 2, 3];
  const occupied = [[1, 2, 3]];
  freeSpot(home, occupied);
  assert.deepEqual(home, [1, 2, 3]);
  assert.deepEqual(occupied, [[1, 2, 3]]);
});
