// Where a thing of the table is drawn, as numbers and matrices: its pose, a glide between two, what its mechanism (a
// door, a lever) adds. Pure.

import * as THREE from 'three';
import type { Mech, MechState, Vec3 } from '../../../shared/model.ts';
import { mechOf, type MechOffset } from '../../../shared/objects/mech.ts';
import type { ObjectGm, ObjectPublic, ObjectView } from '../../../shared/view.ts';

/** The view of a thing this page draws. */
export type Seen = ObjectPublic | ObjectGm;
export const isSeen = (v: ObjectView | undefined): v is Seen => v !== undefined && v.view !== 'absent';

/** World metres, radians, scale. */
export interface Pose { p: Vec3; ry: number; s: number }

export const UP = new THREE.Vector3(0, 1, 0);

export const samePose = (a: Pose, b: Pose) => a.p[0] === b.p[0] && a.p[1] === b.p[1] && a.p[2] === b.p[2] && a.ry === b.ry && a.s === b.s;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const k = Math.min(1, Math.max(0, t));
  const e = k * k * (3 - 2 * k);
  return {
    p: [a.p[0] + (b.p[0] - a.p[0]) * e, a.p[1] + (b.p[1] - a.p[1]) * e, a.p[2] + (b.p[2] - a.p[2]) * e],
    ry: a.ry + wrap(b.ry - a.ry) * e,
    s: a.s + (b.s - a.s) * e,
  };
}

/** In the frame of a group at `origin`; without one, of the world. */
export const poseMatrix = (pose: Pose, origin?: THREE.Vector3): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(pose.p[0] - (origin?.x ?? 0), pose.p[1] - (origin?.y ?? 0), pose.p[2] - (origin?.z ?? 0)),
    new THREE.Quaternion().setFromAxisAngle(UP, pose.ry),
    new THREE.Vector3(pose.s, pose.s, pose.s),
  );

const AXES = { x: new THREE.Vector3(1, 0, 0), y: UP, z: new THREE.Vector3(0, 0, 1) } as const;

/** A mechanism as the page holds it. */
export interface Mechanism { mech: Mech; state: MechState }

/** The mechanism of a view, if it has one. */
export const mechanismOf = (v: ObjectView): Mechanism | null => {
  const m = v.view === 'absent' ? undefined : mechOf(v);
  return m === undefined ? null : { mech: m.mech, state: m.state };
};

/** In the own frame: turned about the axis through the hinge, then moved. Identity in the state an object is built in. */
export function mechMatrix(off: MechOffset): THREE.Matrix4 {
  const [hx, hy, hz] = off.hinge;
  return new THREE.Matrix4().makeTranslation(off.t[0] + hx, off.t[1] + hy, off.t[2] + hz)
    .multiply(new THREE.Matrix4().makeRotationAxis(AXES[off.axis], off.angle))
    .multiply(new THREE.Matrix4().makeTranslation(-hx, -hy, -hz));
}
export const isIdentity = (off: MechOffset) => off.angle === 0 && off.t[0] === 0 && off.t[1] === 0 && off.t[2] === 0;
