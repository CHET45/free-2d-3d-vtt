// The pure rules of looking at what is under the pointer: how far a zoom step goes, when a zoom looks again, where a
// flight to a detail ends, what counts as a double click.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DETAIL_DISTANCE, DOUBLE_MS, DOUBLE_PX, NEAR_SURFACE, ZOOM_BURST_MS, ZOOM_HOLD_PX, ZOOM_RELOOK_MS, detailDistance, isDouble,
  lineInBox, zoomAim, zoomDistance,
} from './camera-aim.ts';

test('the camera comes to 0.3–0.5 m of a surface', () => {
  assert.ok(NEAR_SURFACE >= 0.3 && NEAR_SURFACE <= 0.5, `${NEAR_SURFACE}`);
});

test('a zoom step scales the distance to the point and has no stop before the surface', () => {
  assert.equal(zoomDistance(10, 0.9, NEAR_SURFACE, 60), 9);
  // from 70 m, wheel notch after notch, down to the surface
  let d = 70;
  const seen = [];
  for (let i = 0; i < 200; i++) seen.push((d = zoomDistance(d, 0.95, NEAR_SURFACE, 100)));
  assert.equal(d, NEAR_SURFACE);
  assert.ok(seen.every((x, i) => i === 0 || x <= seen[i - 1]), 'never backs off on the way in');
  assert.ok(seen.filter((x) => x < 2.2).length > 20, 'goes on well past the old stop at 2.2 m');
});

test('a zoom never pushes back a camera already nearer than the stop, nor pulls in one farther than the limit', () => {
  assert.equal(zoomDistance(0.3, 0.9, NEAR_SURFACE, 60), 0.3);
  assert.equal(zoomDistance(0.3, 1.2, NEAR_SURFACE, 60), 0.36);
  assert.equal(zoomDistance(80, 1.1, NEAR_SURFACE, 60), 80);
  assert.equal(zoomDistance(80, 0.5, NEAR_SURFACE, 60), 40);
  assert.equal(zoomDistance(50, 1.5, NEAR_SURFACE, 60), 60);
});

test('a zoom looks under the pointer once per burst: kept while the pointer stays, slid when it moves, looked anew later', () => {
  const at = { x: 100, y: 100, t: 1000, looked: 1000 };
  assert.equal(zoomAim(null, 100, 100, 1000), 'look');
  assert.equal(zoomAim(at, 100 + ZOOM_HOLD_PX, 100, 1000 + ZOOM_BURST_MS - 1), 'keep');
  assert.equal(zoomAim(at, 100 + ZOOM_HOLD_PX + 1, 100, 1100), 'slide');
  assert.equal(zoomAim(at, 100, 100, 1000 + ZOOM_BURST_MS + 1), 'look', 'a pause ends the burst');
  // a long burst with the pointer moving looks again, but never more often than ZOOM_RELOOK_MS
  const long = { x: 100, y: 100, t: 1000 + ZOOM_RELOOK_MS, looked: 1000 };
  assert.equal(zoomAim(long, 200, 100, 1000 + ZOOM_RELOOK_MS), 'look');
  assert.equal(zoomAim(long, 100, 100, 1000 + ZOOM_RELOOK_MS), 'keep');
  assert.ok(ZOOM_RELOOK_MS >= 150, 'rate-limited like the floor probe');
});

test('a flight to a detail ends close to it, never farther than where the camera is', () => {
  assert.equal(detailDistance(70), DETAIL_DISTANCE);
  assert.equal(detailDistance(3), 1.5);
  assert.equal(detailDistance(0.6), NEAR_SURFACE);
  assert.equal(detailDistance(0.3), 0.3);
  assert.ok(DETAIL_DISTANCE >= 1 && DETAIL_DISTANCE <= 3);
});

test('two clicks close in time and place are a double click', () => {
  const a = { x: 10, y: 10, t: 0 };
  assert.equal(isDouble(null, a), false);
  assert.equal(isDouble(a, { x: 10 + DOUBLE_PX, y: 10, t: DOUBLE_MS }), true);
  assert.equal(isDouble(a, { x: 10 + DOUBLE_PX + 1, y: 10, t: 100 }), false);
  assert.equal(isDouble(a, { x: 10, y: 10, t: DOUBLE_MS + 1 }), false);
});

test('where a line runs inside a box: entry and exit along it, or null when it misses', () => {
  const min = [-1, -1, -1];
  const max = [1, 1, 1];
  assert.deepEqual(lineInBox([-5, 0, 0], [1, 0, 0], min, max), [4, 6]);
  assert.deepEqual(lineInBox([0, 0, 0], [0, 0, -1], min, max), [-1, 1], 'from inside: the entry lies behind');
  assert.equal(lineInBox([-5, 3, 0], [1, 0, 0], min, max), null, 'passes above');
  assert.equal(lineInBox([-5, 0, 0], [-1, 0, 0], min, max), null, 'the box lies behind');
  const [t0, t1] = lineInBox([10, 17, 21], [-0.3, -0.8, -0.52], [-60, -1, -60], [60, 15, 60]);
  assert.ok(t0 > 0 && t1 > t0 && Math.abs(17 - 0.8 * t1 - -1) < 1e-9, 'the overview line leaves the example bounds through their floor');
});
