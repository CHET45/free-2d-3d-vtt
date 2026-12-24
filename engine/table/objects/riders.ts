// The figurines that ride on things: while the thing is on its timed move, the figurine is drawn where it has it.

import type { Id } from '../../../shared/model.ts';
import { chainOf, tokenPoseAt } from '../../../shared/objects/carry.ts';
import { motionRuns } from '../../../shared/objects/motion.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { tokenLayer } from '../tokens/attach.ts';
import type { Moves } from './moves.ts';

export interface Riders {
  /** Figurines changed in the store. */
  refresh(): void;
  /**
   * Puts every figurine whose carrier is on a timed move where the carrier has it at this moment of the server clock;
   * one whose carrier stopped goes back to its record, which already holds the end. True while any rides.
   */
  tick(): boolean;
  /** How many this layer drew where their carrier has them in the last frame. */
  count(): number;
}

export function createRiders({ ctx, store }: Table, { carry, now: clockNow }: Pick<Moves, 'carry' | 'now'>): Riders {
  /** The figurines that ride on something, as the store holds them. */
  let riders: Id[] = [];
  /** The figurines this layer drew where their carrier has them in the frame before. */
  const riding = new Set<Id>();
  /** Whether a timed move runs in the chain of objects that carries the figurine `id` at `now`. */
  const carrierRuns = (id: Id, now: number): boolean => {
    const c = store.token(id)?.carrier;
    return c !== undefined && chainOf(carry.read, c).some((x) => x.kind === 'object' && motionRuns(carry.read.object(x.id)?.motion, now));
  };
  return {
    refresh() {
      riders = store.tokens().filter((t) => t.carrier !== undefined).map((t) => t.id);
    },
    tick() {
      if (riders.length === 0 && riding.size === 0) return false;
      const manager = tokenLayer(ctx)?.manager;
      if (!manager) return false;
      const now = clockNow();
      const still = new Set<Id>();
      for (const id of riders) {
        const t = store.token(id);
        if (t === undefined || ctx.device.reducedMotion || !carrierRuns(id, now)) continue;
        const at = tokenPoseAt(carry.read, t, now);
        if (at === null) continue;
        manager.move(id, at.p, at.ry, { snap: true, up: t.up });
        still.add(id);
      }
      for (const id of riding) {
        if (still.has(id)) continue;
        const t = store.token(id);
        if (t !== undefined) manager.move(id, t.p, t.ry, { snap: true, up: t.up });
      }
      riding.clear();
      for (const id of still) riding.add(id);
      return still.size > 0;
    },
    count: () => riding.size,
  };
}
