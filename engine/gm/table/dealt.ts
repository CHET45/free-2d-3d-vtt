// How many presses of «Урон целям» or «Нанести урон» at a line of the journal the GM has had the time to see. Two pages of
// the GM may press at one moment, and the second press is no wish to deal the damage twice: it goes with this number
// (shared/step.ts `castStep`), and the server refuses it when more presses stand at the line. A mark that has come only just
// counts as not seen yet, for the hand was on its way already. What this page did itself is known at once: its presses with
// no answer yet count before their marks come, however long that takes, and one that failed counts no more.

import { castOfStep } from '../../../shared/step.ts';
import type { JournalEntry } from '../../../shared/protocol.ts';
import type { JournalFeed } from '../../table/state/journal.ts';

/** A mark younger than this was not read before the press, ms. */
export const SEEN_MS = 800;

export interface Dealt {
  /** For the press made now. */
  knew(line: string): number;
}

/** What this page itself has on its way to the server (`onTheWay` of ../undo.ts). */
export interface OnTheWay {
  /** The steps of its presses with no answer yet (TableStore.unanswered). */
  steps(): readonly string[];
  /** Its Ctrl+Y has no answer yet. */
  redoing(): boolean;
}

const dealtOf = (e: JournalEntry): number => (e.kind === 'roll' ? e.dealt : e.kind === 'cast' ? e.cast.gm?.dealt : 0) ?? 0;

/** Watches the lines of one kind. */
export function watchDealt(journal: Pick<JournalFeed, 'entries' | 'onChange'>, kind: 'roll' | 'cast', own: OnTheWay, now: () => number = () => performance.now()): Dealt {
  /** `n` stand at the line; `before` of them till `since`; `back`: taken off by Ctrl+Z, and Ctrl+Y may bring them again. */
  interface Mark { n: number; before: number; since: number; back: number }
  let marks = new Map<string, Mark>();
  /** The steps on their way whose mark has come: a mark goes out before the answer. */
  let marked = new Set<string>();
  const seen = (m: Mark): number => (now() - m.since < SEEN_MS ? m.before : m.n);
  /** The presses of this page at a line that have neither an answer nor a mark. */
  const waiting = (line: string): string[] => own.steps().filter((s) => castOfStep(s) === line && !marked.has(s));

  function rise(line: string, m: Mark, n: number): void {
    const mine = waiting(line).slice(0, n - m.n);
    for (const s of mine) marked.add(s);
    const redone = mine.length < n - m.n && m.back > 0 && own.redoing() ? 1 : 0;
    const known = mine.length + redone;
    // marks of others among them are not seen yet, and those of a moment ago still are not
    if (m.n + known < n) Object.assign(m, { before: seen(m) + known, since: now() });
    else m.before += known;
    Object.assign(m, { n, back: redone > 0 ? m.back - 1 : 0 });
  }
  const read = (): void => {
    const still = new Set(own.steps());
    marked = new Set([...marked].filter((s) => still.has(s)));
    const next = new Map<string, Mark>();
    for (const e of journal.entries()) {
      if (e.kind !== kind) continue;
      const n = dealtOf(e);
      const m = marks.get(e.id) ?? { n, before: n, since: -Infinity, back: 0 };
      if (n < m.n) Object.assign(m, { n, before: n, since: -Infinity, back: m.back + m.n - n });
      else if (n > m.n) rise(e.id, m, n);
      next.set(e.id, m);
    }
    marks = next;
  };
  read();
  journal.onChange(read);
  return {
    knew(line) {
      const m = marks.get(line);
      if (!m) return 0;
      const n = seen(m) + waiting(line).length;
      // whatever comes of it, the GM is told: what stands after that is known
      m.since = -Infinity;
      return n;
    },
  };
}
