// Rolls on the server. The server draws the faces and keeps the roll open: the rolling socket gets the faces at once
// (`roll:throw`, its page stops the 3D dice on them and keeps the number hidden), and every socket the visibility
// allows, the roller's included, gets the roll (`roll`) when the roller's page reports the dice landed or at
// t0 + LIMITS.rollMaxMs on the server's clock, whichever comes first. A roller's screen that drops waits for the
// deadline too: a short blip of the network ends the socket while the page may still be rolling, so a disconnect is no
// landing. Nothing else reaches anybody before that moment. A roll changes nothing else on the table.

import { randomInt } from 'node:crypto';
import { formatFormula, parseFormula, rollFormula } from '../shared/dice.ts';
import type { DieSides } from '../shared/dice.ts';
import { newId as makeId } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Character, Id } from '../shared/model.ts';
import type { Ack, RollEvent, RollRequest } from '../shared/protocol.ts';
import { owns } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { journalView, rollRecord } from './journal.ts';
import type { TableSocket } from './session.ts';

/** How the deadline is scheduled; tests fire it by hand. */
export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const REAL_TIMERS: Timers = {
  set(fn, ms) {
    const h = setTimeout(fn, ms);
    // an open roll never keeps the process alive
    h.unref();
    return h;
  },
  clear(h) {
    clearTimeout(h as ReturnType<typeof setTimeout>);
  },
};

/** The actor of the screen that rolled, at the time. */
export interface RollOrigin { actor: Actor }

export type RollListener = (roll: RollEvent, origin: RollOrigin) => void;

export interface Rolls {
  /** Draws, sends the faces to `s` and keeps the roll open. */
  roll(s: TableSocket, req: RollRequest): Ack<{ id: Id; t0: number; until: number }>;
  /** The same roll for the server's own use (the check of «Созидание»): the ack and the roll drawn, null when refused. */
  rollFor(s: TableSocket, req: RollRequest): { ack: Ack<{ id: Id; t0: number; until: number }>; event: RollEvent | null };
  /** The roller's page: the dice of roll `id` stopped. */
  landed(s: TableSocket, id: Id): Ack;
  /** Every roll at the moment it is drawn, with its visibility: for the chronicle. Returns the removal. */
  onRoll(fn: RollListener): () => void;
  /** Every roll at the moment it is shown. Returns the removal. */
  onShown(fn: RollListener): () => void;
  /** Clears every deadline; nothing more is shown. */
  close(): void;
}

interface OpenRoll {
  event: RollEvent;
  socket: TableSocket;
  /** The roller as it was when it rolled. */
  actor: Actor;
  timer: unknown;
}

export function createRolls(o: {
  clock(): number;
  sockets(): Iterable<TableSocket>;
  timers?: Timers;
  /** An integer in 1..sides; the server's default is node's crypto. */
  draw?(sides: DieSides): number;
  newId?(): Id;
  /** The character a roll names (RollRequest.char): its owner may roll for it, the GM for any. */
  char?(id: Id): Character | undefined;
  /** Whether an actor may know a character (shared/view.ts `knowsChar`): the roll names it only to those. */
  knows?(a: Actor, char: Id): boolean;
  /** A figurine as an actor gets it: its character and the name it goes by; null when he does not get it. */
  figure?(a: Actor, token: Id): { char: Id; name: string } | null;
  /** The name an actor knows a character by (shared/view.ts `nameFor`); null when he does not know it at all. */
  named?(a: Actor, char: Id): string | null;
  log?(line: string): void;
}): Rolls {
  const timers = o.timers ?? REAL_TIMERS;
  const draw = o.draw ?? ((sides: DieSides) => randomInt(1, sides + 1));
  const newId = o.newId ?? makeId;
  const open = new Map<Id, OpenRoll>();
  const rolledFns = new Set<RollListener>();
  const shownFns = new Set<RollListener>();

  const originOf = (r: OpenRoll) => ({ actor: { ...r.actor } });
  const tell = (fns: Set<RollListener>, r: OpenRoll) => {
    for (const fn of fns) {
      try {
        // a copy each: a listener that keeps or changes what it got cannot change what the sockets are sent
        fn(structuredClone(r.event), originOf(r));
      } catch (e) {
        // a listener (the chronicle) never holds a roll back
        o.log?.(`Сбой у слушателя броска: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };

  function show(r: OpenRoll): void {
    if (open.get(r.event.id) !== r) return;
    open.delete(r.event.id);
    timers.clear(r.timer);
    // the audience is the journal's one rule: the event `roll` is the roll's line of the journal
    const line = rollRecord(r.event, originOf(r), o.clock());
    for (const socket of o.sockets()) {
      const actor = socket.data.actor;
      const seen = journalView(line, { actor, service: false, knows: (char) => o.knows?.(actor, char) ?? false, figure: (token) => o.figure?.(actor, token)?.name ?? null, named: (char) => o.named?.(actor, char) ?? null });
      // each screen gets the roll as its journal line has it: a character it may not know is left out
      if (seen?.kind === 'roll') socket.emit('roll', seen.roll);
    }
    tell(shownFns, r);
  }

  const listen = (fns: Set<RollListener>, fn: RollListener) => {
    fns.add(fn);
    return () => {
      fns.delete(fn);
    };
  };

  function start(s: TableSocket, req: RollRequest): { ack: Ack<{ id: Id; t0: number; until: number }>; event: RollEvent | null } {
      const refuse = (ack: Ack<{ id: Id; t0: number; until: number }>) => ({ ack, event: null });
      const parsed = parseFormula(req.formula);
      if (!parsed.ok) return refuse({ ok: false, code: 'bad-input', msg: parsed.msg });
      const actor = s.data.actor;
      if (actor.role === 'spectator') return refuse({ ok: false, code: 'forbidden' });
      let char: RollEvent['char'] = null;
      let figure: RollEvent['figure'];
      let privateRoll = false;
      if (req.char !== undefined) {
        const c = o.char?.(req.char);
        if (!c) return refuse({ ok: false, code: 'not-found' });
        // a character the player does not know is answered as one that is not there
        if (actor.role !== 'gm' && !owns(actor, c)) return refuse({ ok: false, code: o.knows?.(actor, c.id) === false ? 'not-found' : 'forbidden' });
        char = { id: c.id, name: c.name };
        privateRoll = c.privateRolls === true;
        // one that is gone, another's or out of the roller's sight takes nothing from the roll: it goes by the character
        const f = req.token === undefined ? null : o.figure?.(actor, req.token) ?? null;
        if (f !== null && f.char === c.id && f.name !== c.name) figure = { token: req.token!, name: f.name };
      }
      const result = rollFormula(parsed.formula, draw);
      const t0 = o.clock();
      const event: RollEvent = {
        id: newId(),
        t0,
        until: t0 + LIMITS.rollMaxMs,
        by: actor.role === 'player' ? actor.name : '',
        role: actor.role,
        formula: formatFormula(parsed.formula),
        label: req.label,
        ...(req.said ? { said: { ...req.said } } : {}),
        vis: privateRoll ? 'gm' : req.vis,
        from: req.from ? { kind: req.from.kind, ref: req.from.ref } : null,
        char,
        ...(figure ? { figure } : {}),
        parts: result.parts,
        total: result.total,
      };
      const r: OpenRoll = { event, socket: s, actor: { ...actor }, timer: null };
      open.set(event.id, r);
      r.timer = timers.set(() => show(r), LIMITS.rollMaxMs);
      s.emit('roll:throw', event);
      tell(rolledFns, r);
      return { ack: { ok: true, id: event.id, t0, until: event.until }, event: structuredClone(event) };
  }

  return {
    roll: (s, req) => start(s, req).ack,
    rollFor: start,

    landed(s, id) {
      const r = open.get(id);
      // another's is answered as none: a roll nobody was shown is not told of by a refusal
      if (r?.socket !== s) return { ok: true };
      show(r);
      return { ok: true };
    },

    onRoll: (fn) => listen(rolledFns, fn),
    onShown: (fn) => listen(shownFns, fn),

    close() {
      for (const r of open.values()) timers.clear(r.timer);
      open.clear();
    },
  };
}
