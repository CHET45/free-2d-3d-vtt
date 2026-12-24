// The actions of the scene (`b.action`): started from the menu, played frame by frame until they are over.

import type { ActionDef } from '../scene.ts';

export interface ActionsHost {
  /** The camera goes where an action is seen from. */
  look(at: NonNullable<ActionDef['focus']>): void;
  /** Its button shows that it plays. */
  busy(id: string, on: boolean): void;
  /** An error ended it for good. */
  broke(what: string, err: unknown): void;
  markDirty(): void;
}

export interface Actions {
  /** `AppContext.playAction`. */
  play(id: string): void;
  /** One frame; true while one was playing at its start. */
  step(dt: number): boolean;
}

export function createActions(list: readonly ActionDef[], { look, busy: showBusy, broke, markDirty }: ActionsHost): Actions {
  const byId = new Map(list.map((a) => [a.id, a]));
  const busy = new Set<ActionDef>();
  /** The actions an error stopped: they start no more. */
  const over = new Set<ActionDef>();
  /** One call of an action; an error in it ends the action for good. */
  const guarded = (a: ActionDef, call: () => boolean): boolean => {
    try {
      return call();
    } catch (err) {
      over.add(a);
      broke(`action "${a.id}"`, err);
      return false;
    }
  };
  return {
    play(id) {
      const a = byId.get(id);
      if (!a) return;
      if (a.focus) look(a.focus);
      if (over.has(a) || !guarded(a, () => (a.start(), true))) return;
      busy.add(a);
      showBusy(a.id, true);
      markDirty();
    },
    step(dt) {
      const playing = busy.size > 0;
      // a Set may lose the entry being visited: no copy per frame
      for (const a of busy) {
        if (guarded(a, () => a.update(dt))) continue;
        busy.delete(a);
        showBusy(a.id, false);
      }
      return playing;
    },
  };
}
