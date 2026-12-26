// The page's journal: the lines of this viewer as the server sends them. The snapshot carries the
// history, `journal` adds a line, `journal:line` changes one that is here, `journal:history` replaces them all (after a rename, after the GM's switch of
// service lines), and a roll shown to this page (`roll`) is its own line, under the id the history gives it. Lines stay
// in the order they came and are kept by their opaque id. The journal tab draws what is here.

import { rollLineId } from '../../../shared/journal.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { JournalEntry, RollEvent, SayTo, Snapshot } from '../../../shared/protocol.ts';
import type { Fail } from './outbox.ts';
import type { Wire } from './store.ts';

export interface JournalFeed {
  /** Oldest first; every line has its own `id`. */
  entries(): readonly JournalEntry[];
  /** Called after every change of the lines. Returns the removal. */
  onChange(fn: () => void): () => void;
  /** Called with every line that comes live, after it is held; not for the lines of a history. */
  onLine(fn: (e: JournalEntry) => void): () => void;
  /**
   * A message to everyone, to the GM or to a player; `names`: the GM's private line to these players, or the one player a
   * player writes to (`to: 'player'`). `id` is its line. `rid`: the same for a
   * message sent again after a silence, which then comes once.
   */
  say(text: string, to: SayTo, names?: readonly string[], rid?: string): Promise<({ ok: true; id: string }) | Fail>;
  /** GM: whether this screen shows the service lines. */
  service(): boolean;
  /**
   * GM: shows the service lines or not; the server answers with the history for the choice. The choice is kept for the
   * next connect even when the request fails. A player's page gets 'forbidden' without sending anything.
   */
  setService(on: boolean): Promise<{ ok: true } | Fail>;
}

export function createJournalFeed(wire: Wire, o: { gm: boolean; cap?: number }): JournalFeed {
  // the server keeps five kinds of lines (rolls, casts and rounds; messages; private ones; service lines; the helper's), each up to its
  // cap, and the pictures shown
  const cap = o.cap ?? LIMITS.journalHistory * 5 + LIMITS.pictureShelf * 2;
  let list: JournalEntry[] = [];
  /** Ids already held: a line that comes twice (a history and a live line crossing) is kept once. */
  let ids = new Set<string>();
  let serviceOn = false;
  const fns = new Set<() => void>();
  const lineFns = new Set<(e: JournalEntry) => void>();

  const told = () => {
    for (const fn of fns) fn();
  };

  function replace(next: readonly JournalEntry[]): void {
    list = next.slice(-cap);
    ids = new Set(list.map((e) => e.id));
    told();
  }

  function push(e: JournalEntry): void {
    if (ids.has(e.id)) return;
    ids.add(e.id);
    list.push(e);
    if (list.length > cap) {
      const out = list.length - cap;
      for (const old of list.slice(0, out)) ids.delete(old.id);
      list = list.slice(out);
    }
    told();
    for (const fn of lineFns) fn(e);
  }

  wire.on('snapshot', (s: Pick<Snapshot, 'journal'>) => {
    replace(Array.isArray(s.journal) ? s.journal : []);
    // every connect starts without the service lines: a GM screen that showed them asks again
    if (o.gm && serviceOn) void wire.request('journal:service', { on: true });
  });
  wire.on('journal:history', (l: JournalEntry[]) => replace(l));
  wire.on('journal', (e: JournalEntry) => push(e));
  wire.on('journal:line', (e: JournalEntry) => {
    if (!ids.has(e.id)) return;
    list = list.map((x) => (x.id === e.id ? e : x));
    told();
  });
  wire.on('roll', (r: RollEvent) => push({ id: rollLineId(r.id), at: r.t0, kind: 'roll', roll: r }));

  return {
    entries: () => list,
    onChange(fn) {
      fns.add(fn);
      return () => {
        fns.delete(fn);
      };
    },
    onLine(fn) {
      lineFns.add(fn);
      return () => {
        lineFns.delete(fn);
      };
    },
    say: (text, to, names, rid) => wire.request<{ id: string }>('say', { ...(names?.length ? { text, to: to === 'player' ? 'player' : 'gm', names: [...names] } : { text, to }), ...(rid === undefined ? {} : { rid }) }),
    service: () => serviceOn,
    async setService(on) {
      if (!o.gm) return { ok: false, code: 'forbidden' };
      serviceOn = on;
      return wire.request('journal:service', { on });
    },
  };
}
