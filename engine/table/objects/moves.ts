// What moves on the server clock: the mechanisms of things, their timed moves, a thing carried along, one that grows. It
// says where each is at this moment, and which of them still run: the layer asks for frames only for these.

import type { Id } from '../../../shared/model.ts';
import { moving, offsetAt, offsetOf, type MechOffset } from '../../../shared/objects/mech.ts';
import { motionRuns, poseAt } from '../../../shared/objects/motion.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { pageCarry } from './carrying.ts';
import { mechanismOf, type Mechanism, type Pose, type Seen } from './pose.ts';
import { appearRuns } from './traits/jjk/appear.ts';

export type Moves = ReturnType<typeof createMoves>;

export function createMoves(table: Table) {
  const { ctx } = table;
  /** Objects whose ready animation or timed move runs or waits for its moment. */
  const animating = new Set<Id>();
  const now = (): number => table.clock.now();
  /** The offset to draw now: the end state with reduced motion, else the moment of the server clock. */
  const offset = (m: Mechanism): MechOffset => (ctx.device.reducedMotion ? offsetOf(m.mech, m.state.v) : offsetAt(m.mech, m.state, now()));
  const swings = (m: Mechanism | null): boolean => m !== null && !ctx.device.reducedMotion && moving(m.mech, m.state, now());
  const carry = pageCarry(table);
  /** A carried record whose carrier is on its way: drawn each frame where the carrier has it (shared/objects/carry.ts). */
  const rides = (v: Seen): boolean => carry.ridePose(v, now()) !== null;
  const travels = (v: Seen): boolean => !ctx.device.reducedMotion && (motionRuns(v.motion, now()) || rides(v));
  /** A thing «Созидание» made, growing on the server clock (appear.ts); never with reduced motion. */
  const grows = (v: Seen): boolean => !ctx.device.reducedMotion && appearRuns(v, now());
  return {
    carry,
    now,
    offset,
    /** Its mechanism is on its way. */
    swings,
    /** It, or what carries it, is on a timed move. */
    travels,
    grows,
    /** The record's pose to draw now: mid-move at the moment of the server clock, the end with reduced motion. */
    pose(v: Seen): Pose {
      const ride = (ctx.device.reducedMotion ? null : carry.ridePose(v, now())) ?? carry.cardPose(v, now());
      if (ride !== null) return { p: ride.p, ry: ride.ry, s: v.s };
      if (ctx.device.reducedMotion || v.motion === undefined) return { p: v.p, ry: v.ry, s: v.s };
      const at = poseAt(v, now());
      return { p: at.p, ry: at.ry, s: v.s };
    },
    /** `v`: the view of a shown object, null for one that plays nothing (destroyed, a surface). */
    track(id: Id, v: Seen | null): void {
      if (v !== null && (swings(mechanismOf(v)) || travels(v) || grows(v))) animating.add(id);
      else animating.delete(id);
    },
    drop: (id: Id): void => void animating.delete(id),
    has: (id: Id): boolean => animating.has(id),
    running: (): Id[] => [...animating],
    count: (): number => animating.size,
  };
}
