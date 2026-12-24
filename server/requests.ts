// The one path of every request: read, check that the world is still the one it was meant for, hand to its handler
// (handlers/) in the lane, read the chronicle's lines off the change, answer once the files are written. A repeat after a
// timeout gets the answer of the first copy.

import { isPlainObject } from '../shared/checkers.ts';
import { runtimeWrite } from '../shared/epoch.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id, Vec3 } from '../shared/model.ts';
import type { Ack, Notice, Requests } from '../shared/protocol.ts';
import type { Readers } from '../shared/validate.ts';
import { tokenHidden } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { createAnswers } from './answers.ts';
import { captureWorld, changeLines } from './chronicle-diff.ts';
import { moveFor } from './fanout.ts';
import type { After, Handlers } from './handlers/context.ts';
import type { Recorder } from './recorder.ts';
import { REQUEST_SPEC, UNCOMPARED } from './request-spec.ts';
import { settled } from './settle.ts';
import type { TableOptions, TableSocket } from './table-types.ts';
import type { World } from './world.ts';

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function badInput(issues: Issue[]): Ack<never> {
  const list = issues.slice(0, LIMITS.issuesPerFile);
  return list.length > 0 ? { ok: false, code: 'bad-input', msg: list[0].msg, issues: list } : { ok: false, code: 'bad-input' };
}

/** The lane's part of a request; the answer it gives back is sent once `wait` (the files) is over, outside the lane. */
interface Handled { reply(r: unknown): void; result: unknown; wait: Promise<void> | null }

export interface TableRequests {
  /** The page may send every request from now on. */
  attach(socket: TableSocket): void;
  /**
   * The answers on their way (a request applied and waiting for its write). `close` sends them before the sockets go:
   * `answered` lives in this process only, and a page that got no answer sends the request again to the next one.
   */
  readonly replying: ReadonlySet<Promise<void>>;
}

export function createRequests(o: Pick<TableOptions, 'log' | 'probe'> & Recorder & {
  world: World;
  handlers: Handlers;
  readers: Readers;
  /** The lane of the table: one change after another. */
  queued(fn: () => unknown | Promise<unknown>): Promise<unknown>;
  clock(): number;
  notice(n: Notice): void;
  /** A spot a player asks for on a 2D map, at a height he may know of (server/walls.ts `settle`). */
  settle(a: Actor, p: Vec3, from?: Vec3): Vec3;
  /** The world on the table now: a request for the one before is refused. */
  worldEpoch(): Id;
  /** The table is closing: a request is neither run nor answered (the page sends it to the next one). */
  closing(): boolean;
}): TableRequests {
  const { world: w, handlers, readers, queued, clock, notice, settle, record, safely, placeOf } = o;
  const answered = createAnswers();
  const replying = new Set<Promise<void>>();

  async function handle(socket: TableSocket, event: keyof Requests, raw: unknown, ackRaw: unknown): Promise<Handled | void> {
    const ack = typeof ackRaw === 'function' ? (ackRaw as (r: unknown) => void) : null;
    // only an intermediate move goes without an answer
    if (!ack && event !== 'token:move') return;
    const reply = (r: unknown) => {
      try {
        ack?.(r);
      } catch {
        // the sender's acknowledgement cannot fail the server
      }
    };
    try {
      o.probe?.op?.(event);
      const receivedEpoch=isPlainObject(raw)?raw.worldEpoch:undefined;
      const payload = isPlainObject(raw) && (Object.hasOwn(raw, 'worldEpoch') || Object.hasOwn(raw, 'rid'))
        ? Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'worldEpoch' && key !== 'rid')) : raw;
      const read = readers[event](payload);
      if (!read.ok) return reply(badInput(read.issues));
      const asked = settled(event, read.value, (p, token) => settle(socket.data.actor, p, token === undefined ? undefined : w.token(token)?.p));
      // Evaluated inside the mutation lane, after any earlier start/reset finished and advanced the boundary.
      if(runtimeWrite(event,read.value)&&receivedEpoch!==o.worldEpoch()) return reply({ok:false,code:'stale',msg:'Состояние мира уже изменилось. Игровое действие из прежней сессии отменено.'});
      const handler = handlers[event] as (s: TableSocket, req: unknown, after: After) => Promise<unknown>;
      const after: After = { durable: REQUEST_SPEC[event].durable, wait: null };
      // every compared handler changes the world before its first await: the lines are read off before another request runs
      const before = UNCOMPARED.has(event) ? null : safely(() => captureWorld(w), null);
      const actor = socket.data.actor;
      const pending = handler(socket, asked, after);
      if (before) {
        const op = event === 'object:set' ? (read.value as Requests['object:set']['req']).op.kind : undefined;
        for (const line of safely(() => changeLines(before, w, { place: placeOf, op }), [])) record(line, actor);
      }
      return { reply, result: await pending, wait: after.wait };
    } catch (e) {
      o.log(`Сбой при обработке «${event}»: ${e instanceof Error && e.stack ? e.stack : textOf(e)}`);
      reply({ ok: false, code: 'internal' });
      notice({ level: 'error', code: 'internal', text: `Сбой на сервере при обработке «${event}»: ${textOf(e)}` });
    }
  }

  function attach(socket: TableSocket): void {
    const on = socket as unknown as { on(event: string, fn: (raw: unknown, ack: unknown) => void): void };
    for (const event of Object.keys(REQUEST_SPEC) as Array<keyof Requests>) {
      on.on(event, (raw, rawAck) => {
        // a closing table writes what it took and answers it; one taken now would be written with its answer lost
        if (o.closing()) return;
        let ack = rawAck;
        const rid = isPlainObject(raw) && typeof raw.rid === 'string' && raw.rid.length > 0 && raw.rid.length <= 64 ? raw.rid : null;
        if (rid !== null && typeof rawAck === 'function') {
          const a = socket.data.actor;
          const sender = a.role === 'player' ? `p:${a.key}` : a.role;
          const known = answered.get(sender, `${event}|${rid}`);
          if (known) {
            // a repeat after a timeout: the answer of the first copy, never a second run
            void known.then((r) => {
              try {
                (rawAck as (r: unknown) => void)(r);
              } catch {
                // the sender's acknowledgement cannot fail the server
              }
              // the page put the figurine where its move meant it: it may have been moved on since
              const t = event === 'token:move' && isPlainObject(raw) && typeof raw.id === 'string' ? w.token(raw.id) : undefined;
              if (t && w.char(t.char) && !tokenHidden(w, socket.data.actor, t)) socket.emit('token:move', moveFor(w, socket.data.actor, t, true, clock()));
            });
            return;
          }
          const settle = answered.open(sender, `${event}|${rid}`);
          ack = (r: unknown) => {
            settle(r);
            (rawAck as (r: unknown) => void)(r);
          };
        }
        const ran = queued(() => handle(socket, event, raw, ack)) as Promise<Handled | void>;
        const answering = ran.then(async (h) => {
          if (!h) return;
          try {
            await h.wait;
          } catch (e) {
            o.log(`Сбой при записи после «${event}»: ${textOf(e)}`);
            return h.reply({ ok: false, code: 'internal' });
          }
          h.reply(h.result);
        }, () => {});
        replying.add(answering);
        void answering.finally(() => replying.delete(answering));
      });
    }
  }

  return { attach, replying };
}
