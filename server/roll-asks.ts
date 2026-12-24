// «Попросить бросок»: the GM asks some players for a roll, each answers once with a roll of his own (server/rolls.ts), and
// the answers gather in one list for the GM. A player learns of a request only when he was asked, and never who else was:
// `asked` goes to nobody else, not even empty, and an answer to a request that is closed, already answered or never meant
// for this player is refused with the same word as one that never was. Kept in memory: a restart of the server, which a
// move to another scene is too, drops the requests.

import { nameKey, newId } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id } from '../shared/model.ts';
import type { Ack, AskedRoll, Requests, RollAsk, RollEvent, RollRequest, Snapshot } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import type { TableSocket } from './table-types.ts';

/** Whom a request waits for or heard from: `rollId` from the draw on, `shown` once the dice landed. */
interface Answer { name: string; rollId: Id | null; shown: RollEvent | null }
interface Ask extends AskedRoll { answers: Map<string, Answer> }

export interface RollAsks {
  ask(req: Requests['roll:ask']['req']): Ack<{ id: Id }>;
  close(id: Id): void;
  /** A roll that answers a request, as it may be thrown; null: this actor has nothing to answer under this id. */
  accept(a: Actor, req: RollRequest): RollRequest | null;
  /** The answer was drawn: the request leaves this player's screens. */
  drawn(a: Actor, id: Id, roll: RollEvent): void;
  /** A roll was shown to its audience: its number goes into the list. */
  shown(roll: RollEvent): void;
  /** This screen has another name: what waits for that name. `left`: nobody is on the line under the old one, whose requests go along. */
  renamed(s: TableSocket, was: Actor, left: boolean): void;
  /** What a snapshot for this viewer holds. */
  first(a: Actor): Pick<Snapshot, 'asked' | 'asks'>;
  /** Another world begins: nothing is asked any more. The snapshots that follow say so. */
  clear(): void;
}

export function createRollAsks(o: { sockets(): Iterable<TableSocket>; newId?(): Id }): RollAsks {
  const open = new Map<Id, Ask>();

  const waitingFor = (key: string): AskedRoll[] => [...open.values()]
    .filter((x) => x.answers.get(key)?.rollId === null)
    .map(({ id, what, note, vis }) => ({ id, what, note, vis }));
  const forGm = (): RollAsk[] => [...open.values()].map(({ id, what, note, vis, answers }) => ({
    id, what, note, vis,
    answers: [...answers.values()].map((x) => ({ name: x.name, ...(x.rollId === null ? {} : { roll: x.shown }) })),
  }));

  function tellPlayers(keys: ReadonlySet<string>): void {
    for (const s of o.sockets()) {
      const a = s.data.actor;
      if (a.role === 'player' && keys.has(a.key)) s.emit('asked', waitingFor(a.key));
    }
  }
  function tellGm(): void {
    const list = forGm();
    for (const s of o.sockets()) if (s.data.actor.role === 'gm') s.emit('asks', list);
  }
  const unanswered = (x: Ask): Set<string> => new Set([...x.answers].filter(([, v]) => v.rollId === null).map(([key]) => key));

  return {
    ask(req) {
      if (open.size >= LIMITS.rollAsks) {
        // one everybody has answered makes room, the oldest first
        const done = [...open.values()].find((x) => [...x.answers.values()].every((v) => v.shown !== null));
        if (!done) return { ok: false, code: 'limit', msg: 'закройте одну из прежних просьб о броске' };
        open.delete(done.id);
      }
      const answers = new Map<string, Answer>();
      for (const name of req.to) if (!answers.has(nameKey(name))) answers.set(nameKey(name), { name, rollId: null, shown: null });
      const id = (o.newId ?? newId)();
      open.set(id, { id, what: req.what, note: req.note, vis: req.vis, answers });
      tellPlayers(new Set(answers.keys()));
      tellGm();
      return { ok: true, id };
    },

    close(id) {
      const x = open.get(id);
      if (!x) return;
      open.delete(id);
      tellPlayers(unanswered(x));
      tellGm();
    },

    accept(a, { ask, ...req }) {
      const x = a.role === 'player' && ask !== undefined ? open.get(ask) : undefined;
      if (!x || a.role !== 'player' || x.answers.get(a.key)?.rollId !== null) return null;
      return {
        ...req,
        // the roller may keep an open answer between himself and the GM, never from the GM who asked
        vis: x.vis === 'all' && req.vis === 'all' ? 'all' : 'gm',
        ...(x.what.kind === 'formula' ? { formula: x.what.formula } : {}),
      };
    },

    drawn(a, id, roll) {
      const answer = a.role === 'player' ? open.get(id)?.answers.get(a.key) : undefined;
      if (!answer || a.role !== 'player') return;
      answer.rollId = roll.id;
      tellPlayers(new Set([a.key]));
      tellGm();
    },

    shown(roll) {
      for (const x of open.values()) {
        for (const answer of x.answers.values()) {
          if (answer.rollId !== roll.id) continue;
          answer.shown = roll;
          tellGm();
          return;
        }
      }
    },

    renamed(s, was, left) {
      const a = s.data.actor;
      const from = was.role === 'player' ? was.key : '';
      if (a.role !== 'player' || a.key === from) return;
      const before = waitingFor(from).length;
      let moved = false;
      for (const x of left ? open.values() : []) {
        const answer = x.answers.get(from);
        if (!answer || x.answers.has(a.key)) continue;
        x.answers.delete(from);
        x.answers.set(a.key, { ...answer, name: a.name });
        moved = true;
      }
      if (before > 0 || waitingFor(a.key).length > 0) s.emit('asked', waitingFor(a.key));
      if (moved) tellGm();
    },

    first(a) {
      if (open.size === 0 || a.role === 'spectator') return {};
      if (a.role === 'gm') return { asks: forGm() };
      const asked = waitingFor(a.key);
      return asked.length > 0 ? { asked } : {};
    },

    clear: () => open.clear(),
  };
}
