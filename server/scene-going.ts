// A change of scene while the next one is made ready (scenes.ts `move`): which step it is at and for how long, for every page
// of the GM, and his «Остаться здесь», which is good until the table leaves.

import type { SceneGoing } from '../shared/protocol.ts';

export interface Trip {
  /** The GM stays: nobody waits for the build any more. */
  signal: AbortSignal;
  /** The build is at page `n` of `of`. */
  page(n: number, of: number): void;
  /** The scene is ready and the table leaves; false: the GM stays after all. */
  start(): boolean;
  /** The table stays here: the scene cannot be played. */
  end(): void;
}

export interface Going {
  /** One change at a time: one under way is given up. */
  begin(to: string, title: string): Trip;
  /** «Остаться здесь»; false: no change is under way, or the table leaves already. */
  stay(): boolean;
  now(): SceneGoing | null;
}

export function sceneGoing(o: { now(): number; tell(going: SceneGoing | null): void }): Going {
  let trip: { at: Omit<SceneGoing, 'ms'>; since: number; give: AbortController } | null = null;
  const now = (): SceneGoing | null => (trip === null ? null : { ...trip.at, ms: o.now() - trip.since });
  const over = (): void => {
    trip = null;
    o.tell(null);
  };
  return {
    now,
    begin(to, title) {
      const own = { at: { to, title, step: 'check' } as Omit<SceneGoing, 'ms'>, since: o.now(), give: new AbortController() };
      const before = trip;
      trip = own;
      before?.give.abort();
      o.tell(now());
      const at = (step: Partial<SceneGoing>): void => {
        own.at = { to, title, step: 'check', ...step };
        o.tell(now());
      };
      return {
        signal: own.give.signal,
        page(n, of) {
          if (trip === own) at({ step: 'build', page: n, of });
        },
        start() {
          if (trip !== own) return false;
          at({ step: 'start' });
          return true;
        },
        end() {
          if (trip === own) over();
        },
      };
    },
    stay() {
      if (trip === null || trip.at.step === 'start') return false;
      const { give } = trip;
      over();
      give.abort();
      return true;
    },
  };
}
