// The clock of the table: what everything that lasts is measured by (a figurine on its way, the turn of a track, the telling
// of the fog, how long a file is not written). It is the clock of the computer, but it never goes back. A clock set back
// while people play (by hand, by the system after a sleep, by another system on the same computer) would hold for that
// long whatever waits for its moment: a player would see no new part of the map for an hour.

import type { SceneObject, Token } from '../shared/model.ts';
import { mechTraitOf } from '../shared/objects/mech.ts';

/**
 * Set back, the clock of the computer leaves the table's ahead of it by as much, until it is set forward again or the
 * server is started anew. Set forward, it takes the table's along: what was under way is over, as after a sleep.
 * `steady`: a time that only grows (performance.now). `far`: called once when the table's clock is well over an hour ahead.
 */
export function tableClock(wall: () => number = () => Date.now(), steady: () => number = () => performance.now(), far: () => void = () => {}): () => number {
  let ahead = 0;
  let told = false;
  let last = wall();
  let at = steady();
  return () => {
    const now = wall();
    const passed = Math.max(0, Math.round(steady() - at));
    const jumped = now + ahead - last - passed;
    // two clocks never go quite alike: only a table's time that would go back is a clock set back
    if (now + ahead < last) ahead = last + passed - now;
    else if (ahead > 0 && jumped > SET_MS) ahead = Math.max(0, ahead - jumped);
    last = Math.max(last, now + ahead);
    at += passed;
    if (ahead > FAR_MS && !told) {
      told = true;
      far();
    }
    return last;
  };
}

/** Moments wrong by more than this are seen in the journal and in the names of the copies; an hour alone passes unsaid. */
const FAR_MS = 3_660_000;

/** A clock that is put right by less than this is not one set forward. */
const SET_MS = 1_000;

/** A moment kept in a file may be this much later than now: a cast sets what it leaves for the end of its show. */
const SOON_MS = 30_000;

/**
 * A moment of a file as the table takes it when it opens: one of the time to come was written before the clock of the
 * computer was set back (or on a computer whose clock is ahead), and what waits for it would not be there until then.
 */
export const notAhead = (moment: number, now: number): number => (moment > now + SOON_MS ? Math.floor(now) : moment);

/** The same for every moment of the figurines and the things just read from their files. */
export function noneAhead({ tokens = [], objects = [] }: { tokens?: readonly Token[]; objects?: readonly SceneObject[] }, now: number): void {
  for (const t of tokens) {
    for (const e of t.effects ?? []) e.t0 = notAhead(e.t0, now);
    if (t.summon) t.summon.since = notAhead(t.summon.since, now);
  }
  for (const o of objects) {
    o.since = notAhead(o.since, now);
    if (o.motion) o.motion.t0 = notAhead(o.motion.t0, now);
    if (o.wreck) o.wreck.at = notAhead(o.wreck.at, now);
    const mech = mechTraitOf(o);
    if (mech) mech.state.since = notAhead(mech.state.since, now);
  }
}
