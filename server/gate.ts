// The gate in front of every packet of a page: what its role may ask (request-spec.ts), how often, and what becomes of a
// packet over its bucket.

import { isPlainObject } from '../shared/checkers.ts';
import type { Requests } from '../shared/protocol.ts';
import { isTv } from '../shared/view.ts';
import { LEGACY, RATES, REQUEST_SPEC } from './request-spec.ts';
import type { Bucket } from './request-spec.ts';
import type { TableSocket } from './table-types.ts';

/** A page of an older build that keeps sending what nobody listens to any more is cut off, and reloads. */
const MAX_DROPS = 300;
const DROP_WINDOW_MS = 10_000;
/** Between two held ends of drags of one page, and how many figurines may wait so (`hold`). */
const DROP_GAP_MS = 200;
const HELD_MOST = 32;

export type Gate = (socket: TableSocket, packet: unknown[], next: () => void) => void;

/**
 * `repeat` knows a request sent again under the id of one already taken (requests.ts): its answer is in memory and it is
 * never run twice, so it is not counted with the new ones, or a page over its bucket would be told 'rate' of what was done.
 * Repeats have a bucket of their own, and past it are counted with the new ones; an id nobody took is a new request.
 */
export function createGate(clock: () => number, repeat: (socket: TableSocket, event: string, raw: unknown) => boolean = () => false): Gate {
  function take(socket: TableSocket, cls: Bucket): boolean {
    const b = socket.data.buckets[cls];
    const now = clock();
    b.tokens = Math.min(RATES[cls].burst, b.tokens + (Math.max(0, now - b.at) / 1000) * RATES[cls].perSec);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  function drop(socket: TableSocket, ack: ((r: unknown) => void) | null, code: 'forbidden' | 'rate'): void {
    const now = clock();
    const drops = socket.data.drops;
    drops.push(now);
    while (drops.length > 0 && now - drops[0] > DROP_WINDOW_MS) drops.shift();
    if (drops.length > MAX_DROPS) {
      socket.disconnect(true);
      return;
    }
    try {
      ack?.({ ok: false, code });
    } catch {
      // the sender's acknowledgement cannot fail the server
    }
  }

  /**
   * An end of a drag over its bucket is never lost, or the figurine would stay in the hand: it waits, a newer one of the
   * same figurine takes its place, and one goes through per DROP_GAP_MS.
   */
  function hold(socket: TableSocket, id: string, go: () => void, ack: ((r: unknown) => void) | null): boolean {
    const held = (socket.data.held ??= new Map());
    if (!held.has(id) && held.size >= HELD_MOST) return false;
    release(socket, id);
    held.set(id, { go, ack });
    socket.data.holding ??= setTimeout(function step() {
      const [first] = held;
      delete socket.data.holding;
      if (first === undefined || !socket.connected) return;
      held.delete(first[0]);
      if (held.size > 0) socket.data.holding = setTimeout(step, DROP_GAP_MS).unref();
      first[1].go();
    }, DROP_GAP_MS).unref();
    return true;
  }
  /** A held end that a newer place of the figurine overtook: answered as done, never played. */
  function release(socket: TableSocket, id: string): void {
    const was = socket.data.held?.get(id);
    if (was === undefined) return;
    socket.data.held?.delete(id);
    try {
      was.ack?.({ ok: true });
    } catch {
      // the sender's acknowledgement cannot fail the server
    }
  }

  return function gate(socket, packet, next) {
    const event = String(packet[0]);
    const last = packet[packet.length - 1];
    // the answer to `time` is a number: a refusal in its place would spoil the page's clock, a missing one only
    // costs that sample
    const ack = packet.length > 1 && typeof last === 'function' && event !== 'time' ? (last as (r: unknown) => void) : null;
    if (socket.data.outdated) {
      // never a drop: a page cut off for its sends would show «Нет связи» instead of «Обновите страницу»
      try {
        ack?.({ ok: false, code: 'stale', msg: 'Страница устарела — обновите её (Ctrl+F5).' });
      } catch {
        // the sender's acknowledgement cannot fail the server
      }
      return;
    }
    const a = socket.data.actor;
    const spec = Object.hasOwn(REQUEST_SPEC, event) ? REQUEST_SPEC[event as keyof Requests] : Object.hasOwn(LEGACY, event) ? LEGACY[event] : null;
    // a television asks for the clock and for nothing else
    if (!spec || !spec.roles.includes(a.role) || (isTv(a) && event !== 'time')) return drop(socket, ack, 'forbidden');
    // over their bucket the repeats are counted as new requests are: a page that had more on its way than the bucket
    // holds is still answered of what was done, and a loop of repeats still runs into a limit
    if (ack && repeat(socket, event, packet[1]) && take(socket, 'again')) return next();
    if (!take(socket, 'any')) return drop(socket, ack, 'rate');
    if (a.role === 'gm' || spec.rate === null) return next();
    const raw = packet[1];
    // a move along a path is a deliberate act with a large message, never a frame of a drag: a bucket of its own
    const pathed = event === 'token:move' && typeof raw === 'object' && raw !== null && (raw as { path?: unknown }).path !== undefined;
    if (pathed) return take(socket, 'path') ? next() : drop(socket, ack, 'rate');
    const final = event === 'token:move' && typeof raw === 'object' && raw !== null && (raw as { final?: unknown }).final === true;
    const moved = event === 'token:move' && isPlainObject(raw) && typeof raw.id === 'string' ? raw.id : '';
    // a final move is never lost to the bucket; intermediate frames over it go silently
    if (final) {
      if (!socket.data.held?.size && take(socket, 'drop')) return next();
      return hold(socket, moved, next, ack) ? undefined : drop(socket, ack, 'rate');
    }
    if (!take(socket, spec.rate)) return drop(socket, event === 'token:move' ? null : ack, 'rate');
    if (moved !== '') release(socket, moved);
    next();
  };
}
