// The door of a name, while players join by a typed one: a browser that never played under it waits as a watcher until the
// GM lets it in. A name nobody took yet is free: with characters, nobody ever; without, nobody since the server
// started, unless the journal keeps private lines of the name, or a request for a roll waits for it, from before.
// Until then it is told that it waits and nothing of the table (door-gate.ts), unless it asked to watch, as anybody without
// a name may. What is known of the browsers: name-binds.ts.

import { nameKey, newId } from '../shared/ids.ts';
import type { Id } from '../shared/model.ts';
import type { Knock, Waiting } from '../shared/protocol.ts';
import { NO_PRINT } from './name-binds.ts';
import type { NameBinds, Print } from './name-binds.ts';
import type { TableSocket } from './session.ts';

/** How long a refused browser is not shown to the GM again, however often it comes back. */
export const REFUSED_MS = 60_000;

/** What a socket waits for. `id`: the same for every page of one browser under one name. */
export interface Want { id: Id; name: string; since: number }

/**
 * The page waits for the GM's word and has not asked to watch: nothing of the table is for it. One that plays under another
 * name meanwhile, or watched before it asked for the name, goes on as it was.
 */
export const atDoor = (s: Pick<TableSocket, 'data'>): boolean => s.data.want !== undefined && s.data.actor.role === 'spectator' && s.data.watches !== true;

export interface NameDoor {
  /** This browser may not take the name now. */
  shut(name: string, print: Print): boolean;
  /** The socket waits for the name; `settle` tells everyone. */
  ask(s: TableSocket, name: string): void;
  /** «Смотреть без персонажа» of a page that waits: from now on it gets what a watcher without a name gets, and waits on. */
  see(s: TableSocket): void;
  /** The GM's answer; false: nobody waits under this id any more. */
  answer(id: Id, ok: boolean): boolean;
  /** After a page came or left, a character changed hands, or the switch turned: who comes in, who waits, who is told. */
  settle(): void;
  list(): Knock[];
  waiting(s: TableSocket): Waiting | null;
  /** The GM has said no to this page a moment ago. */
  refused(s: TableSocket): boolean;
}

export function createNameDoor(o: {
  binds: NameBinds;
  sockets(): Iterable<TableSocket>;
  /** The keys of the names that own characters. */
  owners(): ReadonlySet<string>;
  /** Names are the roster's, or every browser is welcome: nobody waits. */
  open(): boolean;
  keyed(): boolean;
  /** The keys of the names something private is kept for (session.ts). */
  privateNames(): Iterable<string>;
  clock(): number;
  /** Seats the page anew: under the name, or (null) as a watcher. */
  become(s: TableSocket, name: string | null): void;
  tellGm(list: Knock[]): void;
  /** Every change `settle` looks at is judged. */
  settled?(): void;
}): NameDoor {
  const printIn = (s: TableSocket): Print => s.data.print ?? NO_PRINT;
  const refused = new Map<string, number>();
  const spot = (s: TableSocket, name: string): string => `${nameKey(name)}|${printIn(s)}`;
  const isRefused = (s: TableSocket, name: string): boolean => (refused.get(spot(s, name)) ?? 0) > o.clock();
  /** The keys of the names pages play under now or that have something private kept: a crowd of other names never pushes them out of memory (name-binds.ts). */
  const live = (): Set<string> => {
    const out = new Set<string>(o.privateNames());
    for (const s of o.sockets()) if (s.data.actor.role === 'player') out.add(s.data.actor.key);
    return out;
  };
  const shutFor = (owners: ReadonlySet<string>, name: string, print: Print): boolean =>
    !o.open() && !(owners.has(nameKey(name)) ? o.binds.knows(name, print) : o.binds.holds(name, print, live()));
  const gmHere = (): boolean => [...o.sockets()].some((s) => s.data.actor.role === 'gm');
  const told = new WeakMap<TableSocket, string>();
  let toldGm = '[]';

  const list = (): Knock[] => {
    const out = new Map<Id, Knock>();
    for (const s of o.sockets()) {
      const w = s.data.want;
      if (w !== undefined && !isRefused(s, w.name)) out.set(w.id, { id: w.id, name: w.name, since: w.since });
    }
    return [...out.values()].sort((a, b) => a.since - b.since);
  };
  const waiting = (s: TableSocket): Waiting | null => {
    const w = s.data.want;
    if (w === undefined) return null;
    return { name: w.name, state: isRefused(s, w.name) ? 'refused' : gmHere() ? 'asked' : 'away' };
  };

  function ask(s: TableSocket, name: string): void {
    const at = spot(s, name);
    const same = [...o.sockets()].find((x) => x.data.want !== undefined && spot(x, x.data.want.name) === at)?.data.want;
    s.data.want = same ?? { id: newId(), name, since: o.clock() };
  }

  return {
    shut: (name, print) => shutFor(o.owners(), name, print),
    ask,
    see(s) {
      if (!atDoor(s)) return;
      s.data.watches = true;
      o.become(s, null);
    },
    answer(id, ok) {
      const pages = [...o.sockets()].filter((s) => s.data.want?.id === id);
      if (pages.length === 0) return false;
      const { name } = pages[0].data.want!;
      if (ok) o.binds.remember(name, printIn(pages[0]));
      else {
        for (const [key, until] of refused) if (until <= o.clock()) refused.delete(key);
        refused.set(spot(pages[0], name), o.clock() + REFUSED_MS);
      }
      this.settle();
      return true;
    },
    settle() {
      if (!o.keyed()) {
        const loose = [...o.sockets()].filter((s) => s.data.want !== undefined || (s.data.actor.role === 'player' && s.data.bound !== s.data.actor.key));
        const owners = loose.length > 0 ? o.owners() : new Set<string>();
        for (const s of loose) {
          const w = s.data.want;
          if (w === undefined || shutFor(owners, w.name, printIn(s))) continue;
          delete s.data.want;
          delete s.data.watches;
          o.become(s, w.name);
        }
        // judged before any of them is remembered: two pages of a name that has just got its first character both stay
        const seated = loose.flatMap((s) => {
          const a = s.data.actor;
          return a.role === 'player' ? [{ s, a, out: shutFor(owners, a.name, printIn(s)) }] : [];
        });
        for (const { s, a, out } of seated) {
          if (out) {
            delete s.data.watches;
            ask(s, a.name);
            o.become(s, null);
          } else if (owners.has(a.key)) {
            o.binds.remember(a.name, printIn(s));
            s.data.bound = a.key;
          } else {
            o.binds.hold(a.name, printIn(s), live());
          }
        }
      }
      const now = list();
      const text = JSON.stringify(now);
      if (text !== toldGm) {
        toldGm = text;
        o.tellGm(now);
      }
      for (const s of o.sockets()) {
        const w = waiting(s);
        const line = JSON.stringify(w);
        if ((told.get(s) ?? 'null') === line) continue;
        told.set(s, line);
        s.emit('waiting', w);
      }
      o.settled?.();
    },
    list,
    waiting,
    refused: (s) => s.data.want !== undefined && isRefused(s, s.data.want.name),
  };
}
