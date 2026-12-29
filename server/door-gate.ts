// What a page hears while it waits at the door of a name (name-door.ts): that it waits, and nothing of the table. One list
// for every way a message leaves the server, so that a message added later is not heard there either until it is put here.

import { atDoor } from './name-door.ts';
import type { TableIo, TableSocket } from './table-types.ts';

/** `snapshot`: the empty one of `snapshot.ts`. The answers to its own requests (`rename`, `door:watch`, the clock) are no events. */
export const HEARD_AT_DOOR: ReadonlySet<string> = new Set(['snapshot', 'waiting', 'bye']);

interface Packet { data?: unknown }
interface Flags { except?: Set<string> }
/** The part of the adapter that sends to many at once (socket.io-adapter). */
interface Many {
  broadcast(packet: Packet, opts: Flags): void;
  broadcastWithAck(packet: Packet, opts: Flags, ...rest: unknown[]): void;
}

const eventOf = (packet: Packet): unknown => (Array.isArray(packet.data) ? packet.data[0] : undefined);

/** Before the first socket: what is sent to everybody, to a room or past one leaves the waiting pages out. */
export function shutDoor(io: TableIo): void {
  const adapter = io.of('/').adapter as unknown as Many;
  const past = (packet: Packet, opts: Flags): Flags => {
    const event = eventOf(packet);
    if (typeof event === 'string' && HEARD_AT_DOOR.has(event)) return opts;
    const out = [...io.of('/').sockets.values()].filter(atDoor).map((s) => s.id);
    return out.length === 0 ? opts : { ...opts, except: new Set([...(opts.except ?? []), ...out]) };
  };
  const { broadcast, broadcastWithAck } = adapter;
  adapter.broadcast = (packet, opts) => broadcast.call(adapter, packet, past(packet, opts));
  adapter.broadcastWithAck = (packet, opts, ...rest) => broadcastWithAck.call(adapter, packet, past(packet, opts), ...rest);
}

/** First thing for every socket: what is sent to it alone is asked the same. */
export function hush(socket: TableSocket): void {
  const emit = socket.emit.bind(socket) as (event: string, ...args: unknown[]) => boolean;
  (socket as unknown as { emit(event: string, ...args: unknown[]): boolean }).emit = (event, ...args) =>
    (atDoor(socket) && !HEARD_AT_DOOR.has(event) ? true : emit(event, ...args));
}
