// The small sums of the figurine layer: angles, glides, the screen distance of a pick, and what a plate shows.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  foldName,
  FACING_STEP, billboardAngles, facingAlong, glideFactor, hpBar, plateLevel, segmentDistance, shortestAngle, wrapAngle,
} from './math.ts';

const DEG = Math.PI / 180;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

/** A camera `distance` metres from the origin, looking at it from `elevation` degrees above the floor and `heading` degrees round. */
function cameraAt(elevation, heading = 0, distance = 10) {
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 500);
  const flat = distance * Math.cos(elevation * DEG);
  camera.position.set(flat * Math.sin(heading * DEG), distance * Math.sin(elevation * DEG), flat * Math.cos(heading * DEG));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

// ── Angles ───────────────────────────────────────────────────────────────────

test('shortestAngle takes the short way, also across the seam at ±π', () => {
  near(shortestAngle(0, 1), 1);
  near(shortestAngle(1, 0), -1);
  near(shortestAngle(170 * DEG, -170 * DEG), 20 * DEG);
  near(shortestAngle(-170 * DEG, 170 * DEG), -20 * DEG);
  near(shortestAngle(0.5, 0.5 + 4 * Math.PI), 0);
  near(shortestAngle(0, 7 * Math.PI / 2), -Math.PI / 2);
  near(Math.abs(shortestAngle(0, Math.PI)), Math.PI);
  for (let i = 0; i < 200; i++) {
    const from = (i - 100) * 0.37;
    const to = (i * 7 % 40 - 20) * 0.53;
    const turn = shortestAngle(from, to);
    assert.ok(Math.abs(turn) <= Math.PI + 1e-12, `${turn} is more than half a turn`);
    near(Math.sin(from + turn), Math.sin(to), 1e-9);
    near(Math.cos(from + turn), Math.cos(to), 1e-9);
  }
});

test('wrapAngle keeps an angle within half a turn either way and keeps where it points', () => {
  near(wrapAngle(0), 0);
  near(wrapAngle(Math.PI), Math.PI);
  near(wrapAngle(-Math.PI), Math.PI);
  near(wrapAngle(3 * Math.PI / 2), -Math.PI / 2);
  near(wrapAngle(-3 * Math.PI / 2), Math.PI / 2);
  near(wrapAngle(9 * Math.PI / 4), Math.PI / 4);
  for (let i = -50; i <= 50; i++) {
    const a = i * 0.77;
    const w = wrapAngle(a);
    assert.ok(w > -Math.PI && w <= Math.PI, `${w} is outside (-π, π]`);
    near(Math.sin(w), Math.sin(a), 1e-9);
    near(Math.cos(w), Math.cos(a), 1e-9);
  }
  // eight steps of 45° are a full turn: the facing comes back to where it was
  let ry = 0.3;
  for (let i = 0; i < 8; i++) ry = wrapAngle(ry + Math.PI / 4);
  near(ry, 0.3, 1e-9);
});

test('facingAlong looks where the step goes and keeps the old facing for a short one', () => {
  near(facingAlong(0, 0, 0, 1, 9), 0);
  near(facingAlong(0, 0, 1, 0, 9), Math.PI / 2);
  near(facingAlong(0, 0, -1, 0, 9), -Math.PI / 2);
  near(Math.abs(facingAlong(0, 0, 0, -1, 9)), Math.PI);
  near(facingAlong(2, 3, 3, 4, 9), Math.PI / 4);
  assert.equal(FACING_STEP, 0.3);
  assert.equal(facingAlong(0, 0, 0.2, 0.2, 1.25), 1.25);
  assert.equal(facingAlong(5, 5, 5, 5, -2), -2);
  near(facingAlong(0, 0, 0.3, 0, 9), Math.PI / 2);
  // the facing is the one a figurine uses: forward is (sin ry, 0, cos ry)
  const ry = facingAlong(1, 1, 4, -2, 0);
  near(Math.sin(ry), 3 / Math.hypot(3, 3));
  near(Math.cos(ry), -3 / Math.hypot(3, 3));
});

// ── Glide ────────────────────────────────────────────────────────────────────

test('glideFactor covers the same ground in a second whatever the frame rate', () => {
  const after = (fps, rate) => {
    let left = 1;
    for (let i = 0; i < fps; i++) left *= 1 - glideFactor(1 / fps, rate);
    return 1 - left;
  };
  for (const rate of [10, 12]) {
    const at60 = after(60, rate);
    for (const fps of [20, 30, 144]) assert.ok(Math.abs(after(fps, rate) - at60) / at60 < 0.02, `${fps} fps differs from 60`);
    // uneven frames: a hitch of 100 ms among 60 fps frames
    let left = 1 - glideFactor(0.1, rate);
    for (let i = 0; i < 54; i++) left *= 1 - glideFactor(1 / 60, rate);
    assert.ok(Math.abs(1 - left - at60) / at60 < 0.02);
  }
  assert.equal(glideFactor(0, 12), 0);
  assert.ok(glideFactor(1 / 60, 12) > 0 && glideFactor(1 / 60, 12) < 1);
  assert.ok(glideFactor(10, 12) <= 1);
});

// ── Screen distance ──────────────────────────────────────────────────────────

test('segmentDistance measures to the nearest point of the segment', () => {
  // beside the middle
  near(segmentDistance(5, 3, 0, 0, 10, 0), 3);
  // on the segment
  near(segmentDistance(4, 0, 0, 0, 10, 0), 0);
  // beyond either end the end itself is the nearest point
  near(segmentDistance(-3, 4, 0, 0, 10, 0), 5);
  near(segmentDistance(13, -4, 0, 0, 10, 0), 5);
  // exactly at the ends
  near(segmentDistance(0, 0, 0, 0, 10, 0), 0);
  near(segmentDistance(10, 0, 0, 0, 10, 0), 0);
  // a slanted one
  near(segmentDistance(0, 10, 0, 0, 10, 10), Math.SQRT2 * 5);
  // a segment of no length is a point
  near(segmentDistance(3, 4, 0, 0, 0, 0), 5);
});

// ── Cards that face the screen ───────────────────────────────────────────────

test('billboardAngles: a level camera needs no turn and no lean', () => {
  const { azimuth, tilt } = billboardAngles(cameraAt(0));
  near(azimuth, 0, 1e-6);
  near(tilt, 0, 1e-6);
});

test('billboardAngles: the card leans back by what the camera is above 35°, up to 50°', () => {
  near(billboardAngles(cameraAt(20)).tilt, 0, 1e-6);
  near(billboardAngles(cameraAt(35)).tilt, 0, 1e-6);
  near(billboardAngles(cameraAt(60)).tilt, 25 * DEG, 1e-6);
  near(billboardAngles(cameraAt(80)).tilt, 45 * DEG, 1e-6);
  near(billboardAngles(cameraAt(86)).tilt, 50 * DEG, 1e-6);
  near(billboardAngles(cameraAt(90)).tilt, 50 * DEG, 1e-6);
  // a camera under the floor looks up: no lean either
  near(billboardAngles(cameraAt(-30)).tilt, 0, 1e-6);
});

test('billboardAngles: the azimuth turns a card whose front is +Z to the camera', () => {
  for (const heading of [0, 30, 90, 135, 180, -90, -45]) {
    for (const elevation of [0, 40, 75]) {
      const { azimuth } = billboardAngles(cameraAt(elevation, heading));
      near(Math.sin(azimuth), Math.sin(heading * DEG), 1e-6);
      near(Math.cos(azimuth), Math.cos(heading * DEG), 1e-6);
    }
  }
});

test('billboardAngles: straight down the azimuth still follows the top of the screen', () => {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 10, 0);
  // the top of the screen points along -Z, as if the camera had tipped over from a level look along -Z
  camera.rotation.set(-Math.PI / 2, 0, 0);
  camera.updateMatrixWorld();
  const a = billboardAngles(camera);
  near(a.azimuth, 0, 1e-6);
  near(a.tilt, 50 * DEG, 1e-6);
  camera.rotation.set(-Math.PI / 2, 0, 0, 'YXZ');
  camera.rotation.y = Math.PI / 2;
  camera.updateMatrixWorld();
  near(billboardAngles(camera).azimuth, Math.PI / 2, 1e-6);
});

test('billboardAngles writes into the object it is given', () => {
  const out = { azimuth: 9, tilt: 9 };
  assert.equal(billboardAngles(cameraAt(60, 90), out), out);
  near(out.azimuth, Math.PI / 2, 1e-6);
  near(out.tilt, 25 * DEG, 1e-6);
});

// ── Plates ───────────────────────────────────────────────────────────────────

test('plateLevel: every row of the table, first match wins', () => {
  const base = { shown: true, active: false, pc: false, own: false, distance: 10, mode: 'auto', labels: true };
  const rows = [
    // a token that is not drawn has no plate, whatever else is true
    [{ shown: false }, 'off'],
    [{ shown: false, active: true, mode: 'all' }, 'off'],
    // hovered, selected or in hand: everything, in every mode and at any distance
    [{ active: true }, 'full'],
    [{ active: true, mode: 'hover' }, 'full'],
    [{ active: true, labels: false, distance: 300 }, 'full'],
    // only under the pointer
    [{ mode: 'hover' }, 'off'],
    [{ mode: 'hover', pc: true, own: true, distance: 1 }, 'off'],
    // place labels are hidden: dots
    [{ labels: false }, 'dot'],
    [{ labels: false, mode: 'all', pc: true }, 'dot'],
    [{ labels: false, distance: 100 }, 'dot'],
    // every plate
    [{ mode: 'all', distance: 5 }, 'name'],
    [{ mode: 'all', distance: 40 }, 'name'],
    [{ mode: 'all', distance: 40.5 }, 'dot'],
    [{ mode: 'all', distance: 400 }, 'dot'],
    // by state and distance: player characters and the viewer's own figurines
    [{ pc: true, distance: 39 }, 'name'],
    [{ pc: true, distance: 41 }, 'dot'],
    [{ own: true, distance: 40 }, 'name'],
    [{ own: true, distance: 90 }, 'dot'],
    // by state and distance: everyone else
    [{ distance: 20 }, 'name'],
    [{ distance: 20.5 }, 'dot'],
    [{ distance: 40 }, 'dot'],
    [{ distance: 40.5 }, 'off'],
    // high over its floor: the mark stays when nothing else is shown
    [{ high: true, distance: 40.5 }, 'mark'],
    [{ high: true, mode: 'hover' }, 'mark'],
    [{ high: true, distance: 20 }, 'name'],
    [{ high: true, shown: false }, 'off'],
  ];
  for (const [over, want] of rows) assert.equal(plateLevel({ ...base, ...over }), want, JSON.stringify(over));
});

test('hpBar: shares of the bar, its colour and its numbers', () => {
  assert.deepEqual(hpBar({ cur: 23, max: 31, temp: 0 }), { fill: 23 / 31, temp: 0, state: 'ok', down: false, text: '23 / 31' });
  // temporary hit points extend the bar; a full bar makes room for them
  const full = hpBar({ cur: 30, max: 30, temp: 10 });
  near(full.fill, 0.75);
  near(full.temp, 0.25);
  assert.equal(full.text, '30 / 30 +10');
  const hurt = hpBar({ cur: 10, max: 40, temp: 5 });
  near(hurt.fill, 0.25);
  near(hurt.temp, 0.125);
  // green above a half, amber from a quarter, red below
  assert.equal(hpBar({ cur: 21, max: 40, temp: 0 }).state, 'ok');
  assert.equal(hpBar({ cur: 20, max: 40, temp: 0 }).state, 'low');
  assert.equal(hpBar({ cur: 10, max: 40, temp: 0 }).state, 'low');
  assert.equal(hpBar({ cur: 9, max: 40, temp: 0 }).state, 'crit');
  // down at zero and below; the bar never runs backwards
  assert.deepEqual(hpBar({ cur: 0, max: 12, temp: 0 }), { fill: 0, temp: 0, state: 'crit', down: true, text: '0 / 12' });
  assert.deepEqual(hpBar({ cur: -7, max: 12, temp: 0 }), { fill: 0, temp: 0, state: 'crit', down: true, text: '-7 / 12' });
  // more than the maximum fills the bar and no more
  assert.equal(hpBar({ cur: 50, max: 40, temp: 0 }).fill, 1);
  // a sheet without hit points yet
  assert.deepEqual(hpBar({ cur: 0, max: 0, temp: 0 }), { fill: 0, temp: 0, state: 'crit', down: true, text: '0 / 0' });
  // the bar does not allocate when it is given a place to write to
  const out = { fill: 0, temp: 0, state: 'ok', down: false, text: '' };
  assert.equal(hpBar({ cur: 5, max: 10, temp: 0 }, out), out);
  assert.equal(out.state, 'low');
});

test('a right press is a click (the menu of a figurine) while it travels at most a few pixels; a longer drag pans the camera', async () => {
  const { rightClick, RIGHT_CLICK_PX } = await import('./math.ts');
  assert.equal(rightClick({ x: 100, y: 100 }, { x: 100, y: 100 }), true);
  assert.equal(rightClick({ x: 100, y: 100 }, { x: 100 + RIGHT_CLICK_PX, y: 100 }), true);
  assert.equal(rightClick({ x: 100, y: 100 }, { x: 100 + RIGHT_CLICK_PX + 1, y: 100 }), false);
  // no press seen (the menu key of the keyboard, a press that began elsewhere): not a figurine's click
  assert.equal(rightClick(null, { x: 100, y: 100 }), false);
});

test('a long name goes in even lines, whole; a short one and a single word stay as they are', () => {
  assert.equal(foldName('Гоблин 3'), 'Гоблин 3');
  assert.equal(foldName('Путник в капюшоне'), 'Путник в\nкапюшоне');
  assert.equal(foldName('Старшая жрица Затонувшего храма'), 'Старшая жрица\nЗатонувшего\nхрама');
  assert.equal(foldName('Мастеровой-подёнщик'), 'Мастеровой-подёнщик');
});
