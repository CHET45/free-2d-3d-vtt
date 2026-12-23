// The frame of a rig figurine, and whether it gets one. The token layer feeds every rig it draws a `RigFrame` built from
// the token: on a path, the place of `playRigPath` at the metres `placeOnPath` gives for the server moment (the same on
// every page); standing, its feet, normal and facing as drawn. Its lasting states as numbers, its act with the target
// resolved to a world point this frame.
//
// When a rig ticks: only while it is drawn and on screen; then while it travels a path or its act is recent (game
// state, at any quality), while the setting «Декоративная анимация» is on (its idle and the loops of its states are
// decorative), and for a settle window after any change (a new state, an arrival, a turn, a look), at any quality, so
// that its own smoothing (springs, cross-fades) comes to rest instead of freezing mid-way with decor off.

import * as THREE from 'three';
import type { ActTarget, TokenAct, TokenPath, Vec3 } from '../../../shared/model.ts';
import { placeOnPath } from '../../../shared/path.ts';
import type { PathRest } from '../../../shared/path.ts';
import { surfaceFrame } from '../../../shared/surface.ts';
import type { RigFrame } from '../figure/rig-contract.ts';
import { playRigPath } from '../figure/rig-path.ts';

/** An act ticks its rig at any quality for this long after its start, ms: longer than any one-shot of a rig. */
export const RIG_ACT_MS = 8_000;
/** After a change a rig ticks at any quality for this long, ms: longer than the blends and springs of a rig settle in. */
export const RIG_SETTLE_MS = 1_500;

export interface RigWants {
  /** The token is drawn and its body is inside the camera's view. */
  onScreen: boolean;
  /** Its path still runs at `now`. */
  travels: boolean;
  /** Something changed since its last frame. */
  stale: boolean;
  /** The setting «Декоративная анимация». */
  decor: boolean;
  act: TokenAct | undefined;
  /** The server moment, ms. */
  now: number;
  /** The server moment its settle window after the last change ends, ms. */
  settleUntil: number;
}

export function rigWants(w: RigWants): boolean {
  if (!w.onScreen) return false;
  if (w.travels || w.stale || w.decor || w.now < w.settleUntil) return true;
  return w.act !== undefined && w.now >= w.act.t0 && w.now - w.act.t0 < RIG_ACT_MS;
}

export interface RigInput {
  /** The server moment, ms, and the seconds since the frame before. */
  now: number;
  dt: number;
  /** The path while it runs, and what the token stores at its end. */
  path: TokenPath | null;
  rest: PathRest | null;
  /** The token's last path while the table keeps it, run or over: its last segment's grips at the end. Default none. */
  kept?: TokenPath | null;
  /** Where the token stands as drawn when it does not travel: feet, the normal, the facing about it. */
  feet: Readonly<Vec3>;
  up: Readonly<Vec3>;
  ry: number;
  states: RigFrame['states'];
  act: TokenAct | undefined;
  /** The world point of a target this frame; null when this page does not know it. */
  aim(target: ActTarget): Vec3 | null;
}

/** The frame of `input`. */
export function rigFrame(input: RigInput): RigFrame {
  const { act } = input;
  const frame: RigFrame = {
    now: input.now / 1000,
    dt: input.dt,
    feet: [input.feet[0], input.feet[1], input.feet[2]],
    up: [input.up[0], input.up[1], input.up[2]],
    forward: surfaceFrame(input.up, input.ry).forward,
    travel: null,
    states: input.states,
    act: act === undefined ? null : { id: act.id, started: act.t0 / 1000, target: act.target === undefined ? null : input.aim(act.target) },
  };
  if (input.path !== null && input.rest !== null) {
    const at = placeOnPath(input.path, input.now, input.rest.ry, input.rest);
    if (!at.done) {
      const on = playRigPath(input.path.segs, at.metres, at.speed);
      frame.feet = on.feet;
      frame.up = on.up;
      frame.forward = on.forward;
      frame.travel = on.travel;
    }
  }
  const grip = frame.travel === null ? restGrip(input.kept ?? null, frame.feet) : null;
  if (grip !== null) frame.grip = grip;
  return frame;
}

/** A path's end is where the feet are, to this many metres: the figurine still rests where the path left it. */
const AT_END = 0.01;

/** The grips of the last segment of `path` when the feet stand at its end; null otherwise or without grips. Copies. */
export function restGrip(path: TokenPath | null, feet: Readonly<Vec3>): Vec3[] | null {
  const last = path?.segs[path.segs.length - 1];
  const end = last?.points[last.points.length - 1];
  if (!last || !end || !last.holds || last.holds.length === 0) return null;
  if (Math.hypot(end[0] - feet[0], end[1] - feet[1], end[2] - feet[2]) > AT_END) return null;
  return last.holds.map((h): Vec3 => [h[0], h[1], h[2]]);
}

/** Whether anything of the rig casts a shadow now: its frames then need the sun's shadow pass. */
export function castsShadow(object: THREE.Object3D): boolean {
  let casts = false;
  object.traverseVisible((o) => {
    if (!casts && (o as THREE.Mesh).isMesh && o.castShadow) casts = true;
  });
  return casts;
}

const frustum = new THREE.Frustum();
const viewProj = new THREE.Matrix4();
const sphere = new THREE.Sphere();

/** The view of `camera` as last drawn, for `inView`. */
export function cameraView(camera: THREE.Camera): THREE.Frustum {
  viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return frustum.setFromProjectionMatrix(viewProj);
}

/**
 * Whether a body of `height` metres standing at `feet` on the normal `up` may show inside `view`: a ball around its
 * middle, generous, since a rig reaches and leaps away from its token's point.
 */
export function inView(view: THREE.Frustum, feet: THREE.Vector3, up: THREE.Vector3, height: number): boolean {
  sphere.center.copy(feet).addScaledVector(up, height / 2);
  sphere.radius = Math.max(2.5, height * 1.5);
  return view.intersectsSphere(sphere);
}
