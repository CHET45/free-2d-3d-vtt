// The body frames of an assembled figure: where the hips, the chest, the head, the arms and the hands sit.

import { HUMAN_HEIGHT } from '../../../shared/figure.ts';
import type { PartId } from '../../../shared/figure.ts';

export type FrameName = 'root' | 'hips' | 'chest' | 'head' | 'armR' | 'armL' | 'handR' | 'handL';
export type P3 = readonly [x: number, y: number, z: number];

export interface BuildPreset {
  headR: number;
  shoulderHalf: number;
  /** Half-width and half-depth. */
  chest: readonly [number, number];
  waist: readonly [number, number];
  hipHalf: number;
  hipY: number;
  armLength: number;
  armR: number;
  legR: number;
  /** Forward tilt of the chest, radians. */
  lean: number;
}

export const BUILDS: Readonly<Record<PartId<'build'>, BuildPreset>> = Object.freeze({
  medium: { headR: 0.185, shoulderHalf: 0.21, chest: [0.19, 0.13], waist: [0.16, 0.115], hipHalf: 0.17, hipY: 0.74, armLength: 0.56, armR: 0.065, legR: 0.085, lean: 0 },
  slim: { headR: 0.18, shoulderHalf: 0.18, chest: [0.165, 0.11], waist: [0.135, 0.1], hipHalf: 0.15, hipY: 0.76, armLength: 0.56, armR: 0.055, legR: 0.075, lean: 0 },
  athletic: { headR: 0.18, shoulderHalf: 0.25, chest: [0.215, 0.14], waist: [0.145, 0.11], hipHalf: 0.17, hipY: 0.74, armLength: 0.57, armR: 0.075, legR: 0.09, lean: 0 },
  heavy: { headR: 0.19, shoulderHalf: 0.24, chest: [0.24, 0.18], waist: [0.25, 0.2], hipHalf: 0.23, hipY: 0.7, armLength: 0.55, armR: 0.08, legR: 0.105, lean: 0 },
  petite: { headR: 0.2, shoulderHalf: 0.17, chest: [0.155, 0.11], waist: [0.13, 0.1], hipHalf: 0.15, hipY: 0.66, armLength: 0.48, armR: 0.055, legR: 0.072, lean: 0 },
  hulking: { headR: 0.16, shoulderHalf: 0.32, chest: [0.29, 0.2], waist: [0.22, 0.17], hipHalf: 0.2, hipY: 0.72, armLength: 0.66, armR: 0.105, legR: 0.11, lean: 0.17 },
});

/** Stretch of the head sphere: [x, y, z]. */
export const HEADS: Readonly<Record<PartId<'head'>, readonly [number, number, number]>> = Object.freeze({
  round: [1, 1, 1],
  oval: [0.94, 1.08, 0.97],
  angular: [1, 1, 1],
});

export interface RigMetrics extends BuildPreset {
  /** Always HUMAN_HEIGHT: builds differ in proportions only. */
  height: number;
  headScale: readonly [number, number, number];
  headY: number;
  neckY: number;
  shoulderY: number;
  chestY: number;
  waistY: number;
  /** Origin and rotation (radians, order YXZ) of every body frame in the root frame. */
  frames: Readonly<Record<FrameName, { p: P3; r: P3 }>>;
}

/** How far a hanging arm leans away from the body. */
const ARM_SPREAD = (8 * Math.PI) / 180;
/** Held items lean forward from the hand, so a blade does not stand straight up beside the head. */
const GRIP_TILT = 0.3;

/**
 * The frames of a build with a head shape. A chest that leans forward carries the neck, the head and the shoulders
 * with it: they move ahead by as much as the tilt puts the chest's axis ahead at their height.
 */
export function rigFor(build: PartId<'build'>, head: PartId<'head'>): RigMetrics {
  const b = BUILDS[build] ?? BUILDS.medium;
  const headScale = HEADS[head] ?? HEADS.round;
  const headY = HUMAN_HEIGHT - b.headR * headScale[1];
  const neckY = headY - b.headR * headScale[1] - 0.02;
  const shoulderY = neckY - 0.04;
  const waistY = b.hipY + 0.18;
  const chestY = (shoulderY + waistY) / 2;
  const ahead = (y: number) => (y - chestY) * Math.tan(b.lean);

  const armR: P3 = [-b.shoulderHalf, shoulderY, ahead(shoulderY)];
  // the arm hangs along its own −Y, turned outwards about Z
  const handR: P3 = [armR[0] - Math.sin(ARM_SPREAD) * b.armLength, armR[1] - Math.cos(ARM_SPREAD) * b.armLength, armR[2]];
  const mirrored = (p: P3): P3 => [-p[0], p[1], p[2]];
  const frames: Record<FrameName, { p: P3; r: P3 }> = {
    root: { p: [0, 0, 0], r: [0, 0, 0] },
    hips: { p: [0, b.hipY, 0], r: [0, 0, 0] },
    chest: { p: [0, chestY, 0], r: [b.lean, 0, 0] },
    head: { p: [0, headY, ahead(headY)], r: [0, 0, 0] },
    armR: { p: armR, r: [0, 0, -ARM_SPREAD] },
    armL: { p: mirrored(armR), r: [0, 0, ARM_SPREAD] },
    handR: { p: handR, r: [GRIP_TILT, 0, -ARM_SPREAD] },
    handL: { p: mirrored(handR), r: [GRIP_TILT, 0, ARM_SPREAD] },
  };
  return { ...b, height: HUMAN_HEIGHT, headScale, headY, neckY, shoulderY, chestY, waistY, frames };
}
