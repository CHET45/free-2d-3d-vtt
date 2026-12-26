// The page's socket as client modules use it: one object in, one ack out, and nothing queued for later.

import type { Socket } from 'socket.io-client';
import { starter } from '../../shared/starter.ts';
import type { SessionSocket } from '../net/protocol.ts';
import type { Fail } from './state/outbox.ts';
import type { Wire } from './state/store.ts';

const REQUEST_MS = 5_000;
/** So long an ack that is late is still listened for, by who asked to hear it. */
const LATE_MS = 60_000;

/** The answers that bring abilities and things; the others may name people, whose names stay as they are. */
const CONTENT = /^(ability:|object:lib$|construct:list$)/;

const failure = (code: 'offline' | 'timeout' | 'internal'): Fail => ({ ok: false, code });

/** The server answers every request with an Ack; anything else is a fault on its side, never a success. */
function asAck<T>(res: unknown): ({ ok: true } & T) | Fail {
  if (typeof res === 'object' && res !== null && typeof (res as { ok?: unknown }).ok === 'boolean') {
    return res as ({ ok: true } & T) | Fail;
  }
  return failure('internal');
}

export function socketWire(socket: SessionSocket): Wire {
  // Client modules name events as strings; the typed socket only takes the names it declares.
  const raw = socket as unknown as Socket;
  // The server refuses a gameplay write stamped with an older world (before a start or a return to the start):
  // every write carries the epoch of the newest snapshot this page applied. Registered first, so it is set
  // before any other listener of the same snapshot sends.
  let epoch: string | undefined;
  raw.on('snapshot', (s: { worldEpoch?: unknown }) => {
    if (typeof s?.worldEpoch === 'string') epoch = s.worldEpoch;
  });
  const stamp = (req: unknown): unknown =>
    epoch !== undefined && typeof req === 'object' && req !== null && !Array.isArray(req) ? { ...req, worldEpoch: epoch } : req;
  return {
    connected: () => raw.connected,

    on(event, fn) {
      raw.on(event, fn);
    },

    onLink(fn) {
      raw.on('connect', () => fn(true));
      raw.on('disconnect', () => fn(false));
    },

    request<T = {}>(event: string, req: unknown, ms: number = REQUEST_MS, late?: (res: ({ ok: true } & T) | Fail) => void): Promise<({ ok: true } & T) | Fail> {
      // Socket.IO would buffer the packet and replay it after a reconnect, when it may no longer be meant.
      if (!raw.connected) return Promise.resolve(failure('offline'));
      return new Promise((resolve) => {
        let over = false;
        const wait = late && setTimeout(() => {
          over = true;
          resolve(failure('timeout'));
        }, ms);
        try {
          // A timed emit calls back with an error on timeout and when the link drops: the outcome is unknown.
          raw.timeout(late ? LATE_MS : ms).emit(event, stamp(req), (err: unknown, res: unknown) => {
            clearTimeout(wait);
            const ack = err ? failure('timeout') : asAck<T>(CONTENT.test(event) ? starter.fill(res) : res);
            if (!over) resolve(ack);
            else if (!err) late?.(ack);
          });
        } catch {
          clearTimeout(wait);
          resolve(failure('internal'));
        }
      });
    },

    volatile(event, req) {
      if (raw.connected) raw.volatile.emit(event, stamp(req));
    },
  };
}
