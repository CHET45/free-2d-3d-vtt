// The wire of a replay page: the table listens to it as to a socket, the replay's player speaks into it, and every
// request is refused, so that nothing of the replay reaches the server or the live table.

import type { Wire } from '../../table/state/store.ts';
import type { ServerClock } from '../../net/clock.ts';
import { t } from '../../../shared/i18n.ts';

export interface ReplayWire extends Wire {
  /** Tells the page's listeners an event, as the server would have. */
  emit(event: string, value: unknown): void;
}

export const READ_ONLY = t('Это повтор: здесь ничего не меняется.');

export function replayWire(): ReplayWire {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  return {
    connected: () => true,
    on(event, fn) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    },
    onLink(fn) {
      fn(true);
    },
    request: async () => ({ ok: false, code: 'forbidden', msg: READ_ONLY }),
    volatile() {},
    emit(event, value) {
      for (const fn of listeners.get(event) ?? []) fn(value);
    },
  };
}

/** The replay's clock is the page's own: no server to measure against, every moment already «synced». */
export function localClock(): ServerClock {
  return { now: () => Date.now(), synced: true, whenSynced: () => Promise.resolve(), measure: () => Promise.resolve(), dispose() {} };
}
