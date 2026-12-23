// The pure rules of the table camera: how far it tilts, how it rides above the floor, when it looks up at a ceiling.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FLOOR_CLEARANCE,
  PROBE_GAP,
  PROBE_JUMP,
  PROBE_MOVE,
  aboveAll,
  probeDue,
  pullInside,
  FLOOR_STEP,
  MAX_POLAR_DEG,
  floorBelow,
  floorLift,
  floorProbeY,
  looksUpUnder,
  pitchDeg,
  settleLift,
} from './camera-limits.ts';

const rad = (deg) => (deg * Math.PI) / 180;

test('the polar limit lets the camera look well past the horizon, short of straight up', () => {
  assert.ok(MAX_POLAR_DEG >= 150 && MAX_POLAR_DEG <= 165, `limit ${MAX_POLAR_DEG}°`);
});

test('the floor is the surface found under the camera, never below the ground plane of the bounds', () => {
  assert.equal(floorBelow(3, -1), 3);
  assert.equal(floorBelow(null, -1), -1, 'nothing under the camera: the ground plane');
  assert.equal(floorBelow(-4, -1), -1, 'a surface under the ground plane does not let the camera sink');
});

test('the camera looks for the floor from a step above the higher of where it was and where it goes', () => {
  assert.equal(floorProbeY(2, 1), 2 + FLOOR_STEP);
  assert.equal(floorProbeY(-3, 5), 5 + FLOOR_STEP);
  assert.ok(FLOOR_STEP > 0 && FLOOR_STEP < 1);
});

test('the lift raises the camera to the clearance above the floor and is zero while it is higher', () => {
  assert.equal(floorLift(5, 0), 0);
  assert.equal(floorLift(FLOOR_CLEARANCE, 0), 0);
  assert.ok(Math.abs(floorLift(-2, 0) - (2 + FLOOR_CLEARANCE)) < 1e-12);
  assert.ok(Math.abs(floorLift(3.1, 3) - (FLOOR_CLEARANCE - 0.1)) < 1e-12, 'a gallery floor counts like the ground');
  assert.ok(FLOOR_CLEARANCE >= 0.3 && FLOOR_CLEARANCE <= 0.8);
});

test('a rising floor lifts the camera at once; a falling one lets it down smoothly and then exactly', () => {
  assert.equal(settleLift(0, 1.5, 1 / 60), 1.5, 'never a frame inside the floor');
  const down = settleLift(1.5, 0, 1 / 60);
  assert.ok(down < 1.5 && down > 0, `one frame down: ${down}`);
  let lift = 1.5;
  let frames = 0;
  while (lift !== 0 && frames < 600) {
    lift = settleLift(lift, 0, 1 / 60);
    frames++;
  }
  assert.equal(lift, 0, 'it settles exactly, so the camera stops asking for frames');
  assert.ok(frames < 60, `settles within a second: ${frames} frames`);
  assert.equal(settleLift(0.7, 0.7, 1 / 60), 0.7);
});

test('orbiting down from above to the limit: the camera stays above the floor and the view keeps turning up', () => {
  // The controls orbit a target on the floor at 8 m; the rig lifts camera and target together where the orbit sinks
  const floor = 0;
  const r = 8;
  let lastPitch = -Infinity;
  let lowest = Infinity;
  for (let deg = 20; deg <= MAX_POLAR_DEG; deg += 1) {
    const camY = floor + r * Math.cos(rad(deg));
    const lift = floorLift(camY, floorBelow(floor, -1));
    const actualCam = camY + lift;
    const actualTarget = floor + lift;
    lowest = Math.min(lowest, actualCam);
    // the view looks from the camera at the target: its pitch is the pitch of (target - camera)
    const dy = actualTarget - actualCam;
    const pitch = pitchDeg(dy / r);
    assert.ok(pitch > lastPitch, `the view turns up at ${deg}°`);
    lastPitch = pitch;
  }
  assert.ok(Math.abs(lowest - (floor + FLOOR_CLEARANCE)) < 1e-9, `lowest camera ${lowest}`);
  assert.ok(lastPitch > 60, `at the limit the camera looks ${lastPitch.toFixed(1)}° up`);
});

test('pitch of a view direction in degrees above the horizon', () => {
  assert.equal(pitchDeg(0), 0);
  assert.ok(Math.abs(pitchDeg(1) - 90) < 1e-9);
  assert.ok(Math.abs(pitchDeg(-Math.SQRT1_2) + 45) < 1e-9);
  assert.ok(Math.abs(pitchDeg(1.0000001) - 90) < 1e-9, 'rounding past 1 is clamped');
});

test('looks up under a ceiling: below it and steeper than the angle, both needed', () => {
  const up20 = Math.sin(rad(20));
  assert.equal(looksUpUnder(2, up20, 6.4), true, 'default angle 10°');
  assert.equal(looksUpUnder(2, Math.sin(rad(8)), 6.4), false, 'not steep enough');
  assert.equal(looksUpUnder(2, Math.sin(rad(8)), 6.4, 5), true, 'own angle');
  assert.equal(looksUpUnder(7, up20, 6.4), false, 'above the ceiling');
  assert.equal(looksUpUnder(6.4, up20, 6.4), false, 'at the ceiling is not under it');
  assert.equal(looksUpUnder(2, -0.5, 6.4), false, 'looking down');
});

test('the floor is looked for again only after the camera moved a little and a moment passed, or jumped', () => {
  assert.equal(probeDue(null, 0, 0, 0), true, 'nothing known yet');
  const last = { x: 0, z: 0, t: 1 };
  assert.equal(probeDue(last, 0.2, 0.2, 5), false, 'turning in place keeps the floor it has');
  assert.equal(probeDue(last, PROBE_MOVE + 0.01, 0, 1 + PROBE_GAP / 2), false, 'moved, but too soon');
  assert.equal(probeDue(last, PROBE_MOVE + 0.01, 0, 1 + PROBE_GAP), true, 'moved and the moment passed');
  assert.equal(probeDue(last, 0, PROBE_JUMP + 0.01, 1), true, 'a jump looks at once');
  assert.ok(PROBE_MOVE <= 1 && PROBE_GAP <= 0.25 && PROBE_JUMP > PROBE_MOVE);
});

test('above everything that can be stood on there is no floor to look for', () => {
  assert.equal(aboveAll(10, 9), true);
  assert.equal(aboveAll(9 + FLOOR_CLEARANCE, 9), false, 'at the clearance above the top the floor still matters');
  assert.equal(aboveAll(5, Infinity), false, 'an unknown top never skips');
});

test('a floor found above where the probe would now start is not under the camera: it is looked for again', () => {
  const last = { x: 0, z: 0, t: 1, y: 3.2 };
  assert.equal(probeDue(last, 0, 0, 1.01, 5), false, 'still above it');
  assert.equal(probeDue(last, 0, 0, 1.01, 3.2), true, 'at its height');
  assert.equal(probeDue(last, 0, 0, 1.01, 2.9), true, 'under it, at once');
  assert.equal(probeDue({ x: 0, z: 0, t: 1, y: null }, 0, 0, 1.01, -5), false, 'no floor found: nothing to pass under');
});

test('a point pulled along the line from the eye until it is inside the box', () => {
  const box = { min: [-10, -1, -10], max: [10, 15, 10] };
  const eye = [0, 0.5, 5];
  assert.deepEqual(pullInside(eye, [0, 10, 0], box.min, box.max, 2), [0, 10, 0], 'inside: untouched');
  const p = pullInside(eye, [0, 30.5, -5], box.min, box.max, 2);
  assert.ok(Math.abs(p[1] - 15) < 1e-9 && Math.abs(p[2] - (5 - 10 * (14.5 / 30))) < 1e-9, `on the line at the top: ${p}`);
  const short = pullInside(eye, [0, 100.5, 5], box.min, box.max, 20);
  assert.ok(Math.abs(short[1] - 20.5) < 1e-9, 'never closer to the eye than the shortest orbit distance');
  assert.deepEqual(pullInside([0, 20, 0], [0, 40, 0], box.min, box.max, 2), [0, 40, 0], 'an eye outside on that axis does not pull');
});

test('rising above where the last look started counts like a sideways move', () => {
  const last = { x: 0, z: 0, t: 1, from: 2.75, y: 0 };
  assert.equal(probeDue(last, 0, 0, 1.2, 2.75 + PROBE_MOVE - 0.01), false, 'a little higher');
  assert.equal(probeDue(last, 0, 0, 1.2, 2.75 + PROBE_MOVE + 0.01), true, 'higher by a move, after the gap');
  assert.equal(probeDue(last, 0, 0, 1.01, 2.75 + PROBE_MOVE + 0.01), false, 'but not before it');
  assert.equal(probeDue(last, 0, 0, 1.01, 2.75 + PROBE_JUMP + 0.01), true, 'a jump looks at once');
  assert.equal(probeDue(last, 0, 0, 1.2, 1), false, 'going down above the floor found: nothing new');
});
