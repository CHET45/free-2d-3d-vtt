// Pure rules of the table camera: how far it tilts, how it rides above the floor, when it looks up at a ceiling.
// `camera.ts` applies them; they take plain numbers so a test can run them without a page.

/** Largest angle between straight up and the camera seen from its target: past 90° the camera looks up. */
export const MAX_POLAR_DEG = 160;
/** How high the camera keeps above the floor under it, metres. */
export const FLOOR_CLEARANCE = 0.5;
/** How far above itself the camera looks for the floor under it: a lower step it rides over, a higher one it passes under. */
export const FLOOR_STEP = 0.25;
/** Rate (1/s) at which a lift that is no longer needed lets the camera down. */
const LIFT_SETTLE = 14;

/** The floor under the camera: the surface found below it, never under the ground plane of the bounds. */
export function floorBelow(surfaceY: number | null, groundY: number): number {
  return surfaceY === null ? groundY : Math.max(surfaceY, groundY);
}

/** Height a downward probe for the floor starts at: a step above the higher of the last and the new camera height. */
export function floorProbeY(prevY: number, nextY: number): number {
  return Math.max(prevY, nextY) + FLOOR_STEP;
}

/** How far the camera (and its target with it) must rise to stay `clearance` above the floor; 0 while it is higher. */
export function floorLift(cameraY: number, floorY: number, clearance = FLOOR_CLEARANCE): number {
  return Math.max(0, floorY + clearance - cameraY);
}

/** A lift that must grow grows at once (never a frame inside the floor); one that may shrink eases down and then snaps. */
export function settleLift(current: number, wanted: number, dt: number): number {
  if (wanted >= current) return wanted;
  const next = wanted + (current - wanted) * Math.exp(-LIFT_SETTLE * dt);
  return next - wanted < 1e-3 ? wanted : next;
}

/** Degrees above the horizon of a view direction with this unit-length y. */
export function pitchDeg(dirY: number): number {
  return (Math.asin(Math.max(-1, Math.min(1, dirY))) * 180) / Math.PI;
}

/** The camera is below `ceilingY` and looks up steeper than `minDeg`: when a ceiling seen from below should show. */
export function looksUpUnder(cameraY: number, dirY: number, ceilingY: number, minDeg = 10): boolean {
  return cameraY < ceilingY && pitchDeg(dirY) > minDeg;
}

/** The floor is looked for again once the camera moved this far sideways (m)... */
export const PROBE_MOVE = 0.5;
/** ...and this long (s) passed since the last look: a raycast into a large scene costs milliseconds. */
export const PROBE_GAP = 0.15;
/** A sideways move this long (m) looks at once, whatever the time. */
export const PROBE_JUMP = 4;

/** Where and when the floor was last looked for, the height the look started at, and the height found (null: nothing). */
export interface ProbeMark {
  x: number;
  z: number;
  t: number;
  from?: number;
  y?: number | null;
}

/**
 * Whether to look for the floor again; between looks the camera keeps riding the height it found.
 * A floor at or above `fromY`, where the probe would start now, is not under the camera (a flight going down under
 * a gallery): that looks at once. Rising above where the last look started counts like a sideways move, so a floor
 * passed on the way up (a steep dolly out from under a gallery) is found before the camera comes back down on it.
 */
export function probeDue(last: ProbeMark | null, x: number, z: number, now: number, fromY = Infinity): boolean {
  if (!last) return true;
  if (last.y !== undefined && last.y !== null && fromY <= last.y) return true;
  const rise = last.from !== undefined && Number.isFinite(fromY) ? fromY - last.from : 0;
  const d = Math.max(Math.hypot(x - last.x, z - last.z), rise);
  return d > PROBE_JUMP || (d > PROBE_MOVE && now - last.t >= PROBE_GAP - 1e-9);
}

/** The camera is higher than the clearance above the top of everything that can be stood on: no floor can hold it. */
export function aboveAll(cameraY: number, topY: number, clearance = FLOOR_CLEARANCE): boolean {
  return cameraY > topY + clearance;
}

type V3 = readonly [number, number, number];

/**
 * `target` pulled along the line from `eye` until it is inside the box [min, max], but never closer to the eye than
 * `minLen`. An axis on which the eye itself is outside does not pull. The view direction is kept.
 */
export function pullInside(eye: V3, target: V3, min: V3, max: V3, minLen: number): [number, number, number] {
  let k = 1;
  for (let i = 0; i < 3; i++) {
    const d = target[i] - eye[i];
    if (target[i] > max[i] && eye[i] <= max[i] && d > 0) k = Math.min(k, (max[i] - eye[i]) / d);
    if (target[i] < min[i] && eye[i] >= min[i] && d < 0) k = Math.min(k, (min[i] - eye[i]) / d);
  }
  const len = Math.hypot(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]);
  if (len > 0) k = Math.max(k, Math.min(1, minLen / len));
  return [eye[0] + (target[0] - eye[0]) * k, eye[1] + (target[1] - eye[1]) * k, eye[2] + (target[2] - eye[2]) * k];
}

/**
 * A moving object (a platform, a door) asks a camera that did not move to look at its floor again only within this
 * height above that floor (m); a level shown or hidden asks at any height.
 */
export const REFLOOR_NEAR = 3;
