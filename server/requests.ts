// The one path of every request: read, check that the world is still the one it was meant for, hand to its handler
// (handlers/) in the lane, or beside it when it touches nothing of the table (`BESIDE`), read the chronicle's lines off the change, answer once the files are written. A repeat after a
// timeout gets the answer of the first copy.

import { isPlainObject } from '../shared/checkers.ts';
import { runtimeWrite } from '../shared/epoch.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id, Vec3 } from '../shared/model.ts';
import type { Ack, CounterOp, Notice, Requests, SheetOp, VitalsSet } from '../shared/protocol.ts';
import type { Readers } from '../shared/validate.ts';
import { tokenHidden } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { createAnswers } from './answers.ts';
import type { Made } from './answers.ts';
import { captureWorld, changeLines } from './chronicle-diff.ts';
import { moveFor } from './fanout.ts';
import type { After, Handlers } from './handlers/context.ts';
import type { Recorder } from './recorder.ts';
import { BESIDE, HELD_BY_PAUSE, OF_LIBRARY, REQUEST_SPEC, UNCOMPARED } from './request-spec.ts';
import { settled } from './settle.ts';
import type { TableOptions, TableSocket } from './table-types.ts';
import type { Undo } from './undo.ts';
import type { World } from './world.ts';

/** What a page sends beside a request: the world it was meant for, its id for a repeat, the press it was a part of. */
const ENVELOPE: readonly string[] = ['worldEpoch', 'rid', 'step'];
const shortId = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null);

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The page says the same words by itself where it knows of the pause (engine/table/ui/errors.ts). */
const PAUSED = 'Стол на паузе: ходить, применять способности и открывать двери пока нельзя';

function badInput(issues: Issue[]): Ack<never> {
  const list = issues.slice(0, LIMITS.issuesPerFile);
  return list.length > 0 ? { ok: false, code: 'bad-input', msg: list[0].msg, issues: list } : { ok: false, code: 'bad-input' };
}

const ONCE_OPS: ReadonlySet<SheetOp['op']> = new Set(['add', 'quick', 'cell', 'rest', 'condition']);
/**
 * Done twice it would count twice, or be refused as if it had not been done: a step from the number its sender saw, an
 * element or a line added, a cell of the panel that is compared first; a rest or a condition would take back what was
 * spent or taken off since; so would a cast, a roll, a line said, a thing made, taken out or handed over. Only the ids of these outlive
 * the server. A plain value done again is the same value, and a
 * text typed for an hour would write the journal's file at every pause.
 */
const twice = (p: { vitals?: VitalsSet; counters?: CounterOp[]; conditions?: unknown[]; ops?: SheetOp[] }): boolean =>
  p.vitals?.was !== undefined || p.conditions !== undefined || (p.counters ?? []).some((op) => op.op === 'add' || (op.op === 'set' && op.was !== undefined))
  || (p.ops ?? []).some((op) => ONCE_OPS.has(op.op));
const ONCE: { [E in keyof Requests]?: (req: Requests[E]['req']) => boolean } = {
  'char:patch': (req) => twice(req.set), 'token:patch': twice, say: () => true,
  roll: () => true, cast: (req) => req.dry !== true, construct: () => true, make: () => true, 'stash:take': () => true, 'item:give': () => true,
};
/** Of a request that was read and done. */
const onlyOnce = <E extends keyof Requests>(event: E, req: unknown): boolean => ONCE[event]?.(req as Requests[E]['req']) ?? false;

/** The lane's part of a request; the answer it gives back is sent once `wait` (the files) is over, outside the lane. */
interface Handled { reply(r: unknown): void; result: unknown; wait: Promise<void> | null; kept?: Promise<void> }

export interface TableRequests {
  /**
   * The page may send every request from now on. `letGo` puts down what the page held (a figurine in the hand, the eyes it
   * looks through). It runs in the lane after everything the page had asked before it left, which may run later than the
   * end of its link: whatever such a request made the page hold is put down too.
   */
  attach(socket: TableSocket, letGo: () => void): void;
  /**
   * The answers on their way (a request applied and waiting for its write). `close` sends them before the sockets go:
   * `answered` lives in this process only, and a page that got no answer sends the request again to the next one.
   */
  readonly replying: ReadonlySet<Promise<void>>;
  /** The request is a repeat of one this page's sender sent before: it gets that one's answer and is not run (gate.ts). */
  known(socket: TableSocket, event: string, raw: unknown): boolean;
}

export function createRequests(o: Pick<TableOptions, 'log' | 'probe'> & Recorder & {
  world: World;
  handlers: Handlers;
  /** Writes down what the GM's requests did, for his Ctrl+Z. */
  undo: Pick<Undo, 'watch' | 'late' | 'tell'>;
  readers: Readers;
  /** The lane of the table: one change after another. */
  queued(fn: () => unknown | Promise<unknown>): Promise<unknown>;
  /** Reads what `OF_LIBRARY` takes from; never rejects. */
  readLibrary(): Promise<unknown>;
  clock(): number;
  notice(n: Notice): void;
  /** A spot a player asks for on a 2D map, at a height he may know of (server/walls.ts `settle`). */
  settle(a: Actor, p: Vec3, from?: Vec3): Vec3;
  /** The world on the table now: a request for the one before is refused. */
  worldEpoch(): Id;
  /** Where the ids of the changes done are kept between the runs (journal-store.ts). */
  made?: { first(): Made; keep(list: Made): void };
  /** The table is closing: a request is neither run nor answered (the page sends it to the next one). */
  closing(): boolean;
  /** The page may still be at the table (identity.ts). */
  stands(s: TableSocket): boolean;
}): TableRequests {
  const { world: w, handlers, undo, readers, queued, clock, notice, settle, record, safely, placeOf } = o;
  const answered = createAnswers(undefined, o.made);
  const replying = new Set<Promise<void>>();

  /** Where the figurine of a move stands now, to the page that asked for the move alone. */
  function sendPlace(socket: TableSocket, raw: unknown): void {
    const t = isPlainObject(raw) && typeof raw.id === 'string' ? w.token(raw.id) : undefined;
    if (t && w.char(t.char) && !tokenHidden(w, socket.data.actor, t)) socket.emit('token:move', moveFor(w, socket.data.actor, t, true, clock()));
  }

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
      // the link taken off while this one waited in the lane, its page gone before it could be thrown out or not
      if (!o.stands(socket)) return reply({ ok: false, code: 'forbidden' });
      const receivedEpoch=isPlainObject(raw)?raw.worldEpoch:undefined;
      const payload = isPlainObject(raw) && ENVELOPE.some((key) => Object.hasOwn(raw, key))
        ? Object.fromEntries(Object.entries(raw).filter(([key]) => !ENVELOPE.includes(key))) : raw;
      const read = readers[event](payload);
      if (!read.ok) return reply(badInput(read.issues));
      // how high a figurine stands is a part of where it stands: held as a move is
      const held = HELD_BY_PAUSE.has(event) || (event === 'token:patch' && (read.value as { height?: number }).height !== undefined);
      if (w.settings.paused === true && socket.data.actor.role === 'player' && held) {
        // a figurine put down as the pause came: the page that did it shows again where it really is
        if (event === 'token:move' && ack) sendPlace(socket, raw);
        return reply({ ok: false, code: 'paused', msg: PAUSED });
      }
      const asked = settled(event, read.value, (p, token) => settle(socket.data.actor, p, token === undefined ? undefined : w.token(token)?.p));
      // Evaluated inside the mutation lane, after any earlier start/reset finished and advanced the boundary.
      if(runtimeWrite(event,read.value)&&receivedEpoch!==o.worldEpoch()) return reply({ok:false,code:'stale',msg:'Состояние мира уже изменилось. Игровое действие из прежней сессии отменено.'});
      const mark = isPlainObject(raw) ? shortId(raw.step) : null;
      // asked here, in the lane: the press of the other page was over, or has not begun
      if (socket.data.actor.role === 'gm' && undo.late(mark)) return reply({ ok: false, code: 'dealt' });
      const handler = handlers[event] as (s: TableSocket, req: unknown, after: After) => Promise<unknown>;
      const after: After = { durable: REQUEST_SPEC[event].durable, wait: null };
      // every compared handler changes the world before its first await: the lines are read off before another request runs
      const before = UNCOMPARED.has(event) ? null : safely(() => captureWorld(w), null);
      const actor = socket.data.actor;
      // the changes of others while it runs beside the lane are no step of its sender
      const step = BESIDE.has(event) ? null : safely(() => undo.watch(socket, event, asked, mark), null);
      const pending = handler(socket, asked, after);
      if (before) {
        const op = event === 'object:set' ? (read.value as Requests['object:set']['req']).op.kind
          : event === 'undo:step' ? ((read.value as Requests['undo:step']['req']).again ? 'redo' : 'undo') : undefined;
        for (const line of safely(() => changeLines(before, w, { place: placeOf, op }), [])) record(line, actor);
      }
      const result = await pending;
      safely(() => {
        step?.(result);
        undo.tell();
      }, undefined);
      return { reply, result, wait: after.wait, ...(after.kept ? { kept: after.kept } : {}) };
    } catch (e) {
      o.log(`Сбой при обработке «${event}»: ${e instanceof Error && e.stack ? e.stack : textOf(e)}`);
      reply({ ok: false, code: 'internal' });
      notice({ level: 'error', code: 'internal', text: `Сбой на сервере при обработке «${event}»: ${textOf(e)}` });
    }
  }

  /** Whose answers a page asks for, and under what its request is remembered. */
  function named(socket: TableSocket, event: string, raw: unknown): { sender: string; key: string; rid: string | null } {
    const a = socket.data.actor;
    const rid = isPlainObject(raw) ? shortId(raw.rid) : null;
    return { sender: a.role === 'player' ? `p:${a.key}` : a.role, key: `${event}|${rid}`, rid };
  }
  function known(socket: TableSocket, event: string, raw: unknown): boolean {
    const { sender, key, rid } = named(socket, event, raw);
    return rid !== null && (answered.get(sender, key) !== undefined || answered.wasDone(sender, key));
  }

  function attach(socket: TableSocket, letGo: () => void): void {
    const s = socket as unknown as {
      on(event: string, fn: (...args: unknown[]) => void): void;
      use(fn: (packet: unknown[], next: () => void) => void): void;
    };
    // Socket.IO hands a request over on the next tick, and not at all when the link ended within this one: a page that is
    // reloaded sends its last words and is gone in the same breath. What has come and was not handed over runs then,
    // unless it was the server that threw the page out.
    const come: unknown[][] = [];
    s.use((packet, next) => {
      if (Object.hasOwn(REQUEST_SPEC, String(packet[0]))) come.push(packet);
      next();
    });
    s.on('disconnect', (reason) => {
      if (reason === 'transport close' || reason === 'transport error') for (const [event, raw, ack] of come.splice(0)) take(event as keyof Requests, raw, ack);
      void inTurn(() => {
        if (!o.closing()) safely(letGo, undefined);
      });
    });
    /** The library is read for a request of this page: what the page asks after it keeps its order. */
    let reading: Promise<unknown> | null = null;
    /** Into the lane, behind what the page has asked before. */
    const inTurn = (fn: () => unknown, ofLibrary = false): Promise<unknown> => {
      if (ofLibrary) {
        const mine: Promise<unknown> = Promise.all([reading, o.readLibrary()]).then(() => {
          if (reading === mine) reading = null;
        });
        reading = mine;
      }
      // the table began to close meanwhile: neither run nor answered, as one that comes later
      return reading === null ? queued(fn) : reading.then(() => (o.closing() ? undefined : queued(fn)));
    };
    const take = (event: keyof Requests, raw: unknown, rawAck: unknown): void => {
      // a closing table writes what it took and answers it; one taken now would be written with its answer lost
      if (o.closing()) return;
      let ack = rawAck;
      const { sender, key, rid } = named(socket, event, raw);
      if (rid !== null && typeof rawAck === 'function') {
        const known = answered.get(sender, key);
        if (known) {
          // a repeat after a timeout: the answer of the first copy, never a second run
          void known.then((r) => {
            try {
              (rawAck as (r: unknown) => void)(r);
            } catch {
              // the sender's acknowledgement cannot fail the server
            }
            // the page put the figurine where its move meant it: it may have been moved on since
            if (event === 'token:move') sendPlace(socket, raw);
          });
          return;
        }
        // done by the server before this one, which had no time to say so: the page has the outcome in its snapshot, and
        // knows by an answer without its members that this one did nothing
        if (answered.wasDone(sender, key)) return void rawAck({ ok: true });
        const settle = answered.open(sender, key);
        ack = (r: unknown) => {
          settle(r);
          (rawAck as (r: unknown) => void)(r);
        };
      }
      const ran = (BESIDE.has(event) ? handle(socket, event, raw, ack) : inTurn(() => handle(socket, event, raw, ack), OF_LIBRARY.has(event))) as Promise<Handled | void>;
      const answering = ran.then(async (h) => {
        if (!h) return;
        const now = socket.data.actor;
        // a name put right: the characters came along, and so do the answers his page may still ask for
        if (event === 'rename' && now.role === 'player' && ((h.result as { carried?: number }).carried ?? 0) > 0) answered.moved(sender, `p:${now.key}`);
        if (rid !== null && onlyOnce(event, raw) && isPlainObject(h.result) && h.result.ok === true) {
          if (h.kept) void h.kept.then(() => answered.done(sender, key));
          else answered.done(sender, key);
        }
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
    };
    for (const event of Object.keys(REQUEST_SPEC) as Array<keyof Requests>) {
      s.on(event, (raw, ack) => {
        come.shift();
        take(event, raw, ack);
      });
    }
  }

  return { attach, replying, known };
}
