// Flights out of a hidden hand.

import type { Id, SceneObject } from '../shared/model.ts';
import { motionRuns } from '../shared/objects/motion.ts';
import type { Touched } from './ops.ts';
import type { Timers } from './rolls.ts';

export interface Flights {
  /** After an operation: the things it touched may have started to fly, or stopped. */
  watch(t: Touched): void;
  /** Nobody waits for a landing any more. */
  clear(): void;
}

/**
 * One delivery timer per flight that left a carrier's hand (Motion.left): a player who may not know that carrier gets
 * the thing only when it lands (shared/view.ts objectLevelIn), so the fanout looks at it again at that moment, as a
 * roll is shown at its moment. The timer changes nothing in the world.
 */
export function createFlights(o: {
  timers: Timers;
  clock(): number;
  object(id: Id): SceneObject | undefined;
  /** The thing is there now: whoever may see it gets it. */
  landed(id: Id): void;
}): Flights {
  const { timers, clock } = o;
  const flights = new Map<Id, unknown>();
  function watchFlights(t: Touched): void {
    if (t.objects === undefined) return;
    const now = clock();
    for (const id of t.objects) {
      const was = flights.get(id);
      if (was !== undefined) {
        timers.clear(was);
        flights.delete(id);
      }
      const m = o.object(id)?.motion;
      if (m?.left === undefined || !motionRuns(m, now)) continue;
      flights.set(id, timers.set(() => {
        flights.delete(id);
        o.landed(id);
      }, m.t0 + m.dur - now + 1));
    }
  }

  return {
    watch: watchFlights,
    clear() {
      for (const timer of flights.values()) timers.clear(timer);
      flights.clear();
    },
  };
}
