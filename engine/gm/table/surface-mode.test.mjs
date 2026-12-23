// The GM puts a figurine on any surface: the spot and the normal a click on a face gives.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLACE_SURFACE_MODE, surfaceSpot } from './surface-mode.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const nearVec = (a, b, eps = 1e-9) => a.forEach((v, i) => near(v, b[i], eps));

test('a click on a wall face sets the feet on the wall and up to its normal', () => {
  const spot = surfaceSpot([5, 1.4, 2], [-1, 0, 0], [0, 3, 2]);
  assert.deepEqual(spot, { p: [5, 1.4, 2], up: [-1, 0, 0] });
});

test('a face seen from its back side gives the normal that looks at the camera', () => {
  // a double-sided wall hit from the side its geometric normal looks away from
  const spot = surfaceSpot([5, 1.4, 2], [1, 0, 0], [0, 3, 2]);
  assert.deepEqual(spot.up, [-1, 0, 0]);
});

test('a ceiling seen from below gives up straight down', () => {
  const spot = surfaceSpot([2, 3, 2], [0, 1, 0], [0, 1.6, 0]);
  assert.deepEqual(spot.up, [0, -1, 0]);
  nearVec(spot.p, [2, 3, 2]);
});

test('a floor, and a slope a figurine stands on, give +Y: the figurine stands upright there as anywhere on a floor', () => {
  assert.deepEqual(surfaceSpot([1, 0, 1], [0, 1, 0], [0, 10, 10]).up, [0, 1, 0]);
  assert.deepEqual(surfaceSpot([1, 0, 1], [0.6, 0.8, 0], [10, 10, 0]).up, [0, 1, 0]);
});

test('a slanted wall keeps its own normal, of length one', () => {
  const spot = surfaceSpot([0, 1, 0], [0.8, -0.6, 0], [10, -5, 0]);
  nearVec(spot.up, [0.8, -0.6, 0], 1e-4);
  near(Math.hypot(...spot.up), 1, 2e-4);
});

test('a face without a direction gives nothing', () => {
  assert.equal(surfaceSpot([0, 0, 0], [0, 0, 0], [0, 1, 0]), null);
});

test("the mode id is exported for the tools menu's row «На стену» (tools.ts)", () => {
  assert.equal(PLACE_SURFACE_MODE, 'place-surface');
});
