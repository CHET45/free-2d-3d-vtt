// «Попросить бросок»: the GM asks some players for a roll, each answers once with a roll of his own (server/rolls.ts), and
// the answers gather in one list for the GM. A player learns of a request only when he was asked, and never who else was:
// `asked` goes to nobody else, not even empty, and an answer to a request that is closed, already answered or never meant
// for this player is refused with the same word as one that never was. The open requests are kept in the campaign's
// journal file (journal-store.ts), so a restart of the server, which a move to another scene is too, keeps them; an
// answer whose dice were still rolling when the server stopped is open again. A world begun anew drops them.

import { nameKey, newId } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id } from '../shared/model.ts';
import type { Ack, AskedRoll, Requests, RollAsk, RollEvent, RollRequest, Snapshot } from '../shared/protocol.ts';
import { rowFrom, rowLabel } from '../shared/sheet.ts';
import type { Actor } from '../shared/view.ts';
import type { TableSocket } from './table-types.ts';

/** Whom a request waits for or heard from: `rollId` from the draw on, `shown` once the dice landed. */
export interface Answer {
  name: string; rollId: Id | null; shown: RollEvent | null;
  /** The figurine the answer is for, with its character, where one is asked for (`askSaves`). */
  token?: Id; char?: Id;
}
/** `line`: the line of the journal whose saving throws are asked for; the answers go there, and the request ends with the last. */
interface Ask extends Omit<AskedRoll, 'token' | 'char'> { line?: string; answers: Map<string, Answer> }

/** A request as it is kept between the runs (journal-store.ts): its answers by name, the key follows from the name. */
export interface KeptAsk extends Omit<Ask, 'answers'> { answers: Answer[] }

/** Whose saving throw is asked for: a player at the table, for a figurine of his character. */
export interface SaveOf { name: string; token: Id; char: Id }
/** What becomes of the saving throws asked for at a line of the journal: asked of `name`, rolled, or asked no more. */
export interface SavesTold {
  waits(line: string, token: Id, name: string): void;
  rolled(line: string, token: Id, roll: RollEvent): void;
  dropped(line: string, tokens: readonly Id[]): void;
}

export interface RollAsks {
  ask(req: Requests['roll:ask']['req']): Ack<{ id: Id }>;
  close(id: Id): void;
  /**
   * Asks for saving throw `row` at a line of the journal, each player for his figurine; one with several gets them one after
   * another. Returns those who were not asked, since too many requests are open.
   */
  askSaves(line: string, row: string, of: readonly SaveOf[]): readonly SaveOf[];
  /** The saving throws asked for and not rolled. */
  saves(): Array<SaveOf & { line: string }>;
  /** The saving throw of this figurine is asked for no more; false: its dice are rolling, it is on its way. */
  dropSave(line: string, token: Id): boolean;
  /** A roll that answers a request, as it may be thrown, named by what was asked; null: this actor has nothing to answer under this id. */
  accept(a: Actor, req: RollRequest): RollRequest | null;
  /** The answer was drawn: the request leaves this player's screens. */
  drawn(a: Actor, id: Id, roll: RollEvent): void;
  /** A roll was shown to its audience: its number goes into the list. */
  shown(roll: RollEvent): void;
  /** This screen has another name: what waits for that name. `left`: nobody is on the line under the old one, whose requests go along. */
  renamed(s: TableSocket, was: Actor, left: boolean): void;
  /** What a snapshot for this viewer holds. */
  first(a: Actor): Pick<Snapshot, 'asked' | 'asks'>;
  /** The keys of the names a request waits for: whoever takes such a name reads it (name-binds.ts guards them). */
  names(): Set<string>;
  /** Another world begins: nothing is asked any more. The snapshots that follow say so. */
  clear(): void;
}

export function createRollAsks(o: {
  sockets(): Iterable<TableSocket>;
  newId?(): Id;
  /** Where the requests outlast the server: what the last run left, and every change after. Without it they live in memory. */
  kept?: { first(): readonly KeptAsk[]; keep(list: KeptAsk[]): void };
  saves?: SavesTold;
}): RollAsks {
  const open = new Map<Id, Ask>();
  for (const x of o.kept?.first() ?? []) {
    const answers = new Map<string, Answer>();
    // the rolls of the last run are gone with it: an answer still rolling is to be rolled again
    for (const a of x.answers) answers.set(nameKey(a.name), a.rollId !== null && a.shown === null ? { ...a, rollId: null } : { ...a });
    if (answers.size > 0 && open.size < LIMITS.rollAsks) open.set(x.id, { id: x.id, what: x.what, note: x.note, vis: x.vis, ...(x.line === undefined ? {} : { line: x.line }), answers });
  }
  const keep = (): void => o.kept?.keep([...open.values()].map(({ answers, ...x }) => ({ ...x, answers: [...answers.values()].map((a) => ({ ...a })) })));

  const waitingFor = (key: string): AskedRoll[] => [...open.values()].flatMap(({ id, what, note, vis, answers }) => {
    const x = answers.get(key);
    return x?.rollId === null ? [{ id, what, note, vis, ...(x.char === undefined ? {} : { char: x.char }), ...(x.token === undefined ? {} : { token: x.token }) }] : [];
  });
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
  const allShown = (x: Ask): boolean => [...x.answers.values()].every((v) => v.shown !== null);
  /** Another request opens; false: there are too many. One everybody has answered makes room, the oldest first. */
  function put(x: Ask): boolean {
    if (open.size >= LIMITS.rollAsks) {
      const done = [...open.values()].find(allShown);
      if (!done) return false;
      open.delete(done.id);
    }
    open.set(x.id, x);
    keep();
    tellPlayers(new Set(x.answers.keys()));
    tellGm();
    return true;
  }
  const FULL = { ok: false, code: 'limit', msg: 'закройте одну из прежних просьб о броске' } as const;
  const unanswered = (x: Ask): Set<string> => new Set([...x.answers].filter(([, v]) => v.rollId === null).map(([key]) => key));

  return {
    ask(req) {
      const answers = new Map<string, Answer>();
      for (const name of req.to) if (!answers.has(nameKey(name))) answers.set(nameKey(name), { name, rollId: null, shown: null });
      const id = (o.newId ?? newId)();
      return put({ id, what: req.what, note: req.note, vis: req.vis, answers }) ? { ok: true, id } : FULL;
    },

    askSaves(line, row, of) {
      for (let left = [...of]; left.length > 0;) {
        const answers = new Map<string, Answer>();
        for (const { name, token, char } of left) if (!answers.has(nameKey(name))) answers.set(nameKey(name), { name, rollId: null, shown: null, token, char });
        if (!put({ id: (o.newId ?? newId)(), what: { kind: 'row', row }, note: '', vis: 'all', line, answers })) return left;
        const now = [...answers.values()];
        for (const x of now) o.saves?.waits(line, x.token!, x.name);
        left = left.filter((x) => !now.some((y) => y.token === x.token));
      }
      return [];
    },

    saves: () => [...open.values()].flatMap(({ line, answers }) => [...answers.values()].flatMap(({ name, rollId, token, char }) =>
      (line !== undefined && token !== undefined && char !== undefined && rollId === null ? [{ line, name, token, char }] : []))),

    dropSave(line, token) {
      for (const x of open.values()) {
        const [key, answer] = [...x.answers].find(([, v]) => v.token === token) ?? [];
        if (x.line !== line || key === undefined || answer === undefined) continue;
        if (answer.rollId !== null) return false;
        x.answers.delete(key);
        if (allShown(x)) open.delete(x.id);
        keep();
        tellPlayers(new Set([key]));
        tellGm();
        o.saves?.dropped(line, [token]);
        return true;
      }
      return true;
    },

    close(id) {
      const x = open.get(id);
      if (!x) return;
      open.delete(id);
      keep();
      tellPlayers(unanswered(x));
      tellGm();
      if (x.line !== undefined) o.saves?.dropped(x.line, [...x.answers.values()].flatMap((v) => (v.shown === null && v.token !== undefined ? [v.token] : [])));
    },

    accept(a, { ask, said: _said, ...req }) {
      const x = a.role === 'player' && ask !== undefined ? open.get(ask) : undefined;
      const answer = a.role === 'player' ? x?.answers.get(a.key) : undefined;
      if (!x || answer?.rollId !== null) return null;
      return {
        ...req,
        ...(answer.char === undefined ? {} : { char: answer.char, token: answer.token }),
        // the roller may keep an open answer between himself and the GM, never from the GM who asked
        vis: x.vis === 'all' && req.vis === 'all' ? 'all' : 'gm',
        // it is called what the GM asked for, whatever the page says; its own dice are the player's to choose for a row
        ...(x.what.kind === 'formula' ? { formula: x.what.formula, label: x.what.formula, from: { kind: 'free' as const, ref: '' } } : { label: rowLabel(x.what.row), from: rowFrom(x.what.row) }),
      };
    },

    drawn(a, id, roll) {
      const answer = a.role === 'player' ? open.get(id)?.answers.get(a.key) : undefined;
      if (!answer || a.role !== 'player') return;
      answer.rollId = roll.id;
      keep();
      tellPlayers(new Set([a.key]));
      tellGm();
    },

    shown(roll) {
      for (const x of open.values()) {
        for (const answer of x.answers.values()) {
          if (answer.rollId !== roll.id) continue;
          answer.shown = roll;
          // the numbers stand at the line of the cast: a list of them besides would only have to be closed
          if (x.line !== undefined && allShown(x)) open.delete(x.id);
          keep();
          tellGm();
          if (x.line !== undefined && answer.token !== undefined) o.saves?.rolled(x.line, answer.token, roll);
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
        if (x.line !== undefined && answer.token !== undefined && answer.shown === null) o.saves?.waits(x.line, answer.token, a.name);
      }
      if (before > 0 || waitingFor(a.key).length > 0) s.emit('asked', waitingFor(a.key));
      if (moved) keep();
      if (moved) tellGm();
    },

    first(a) {
      if (open.size === 0 || a.role === 'spectator') return {};
      if (a.role === 'gm') return { asks: forGm() };
      const asked = waitingFor(a.key);
      return asked.length > 0 ? { asked } : {};
    },

    names: () => new Set([...open.values()].flatMap((x) => [...unanswered(x)])),

    clear() {
      const waited = [...open.values()].map(({ line, answers }) => ({ line, tokens: [...answers.values()].flatMap((v) => (v.shown === null && v.token !== undefined ? [v.token] : [])) }));
      open.clear();
      keep();
      // the line of the cast may stay in the journal: nobody is awaited at it
      for (const { line, tokens } of waited) if (line !== undefined && tokens.length > 0) o.saves?.dropped(line, tokens);
    },
  };
}
