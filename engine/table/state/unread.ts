// What this viewer has not read of the journal yet: the messages of others, and what the GM showed while this page was not
// there. A roll, a cast or a round has its own label or picture on the screen when it happens and would only drive the
// number up; a message to everyone shows nowhere else, so it counts beside the private ones. How far the journal was read is kept in the browser, per name, as the server's time
// of the last message: ids count nothing, and a line this viewer lacks is no part of it. Pure.

import { nameKey, sameName } from '../../../shared/ids.ts';
import { isMark } from '../../../shared/journal.ts';
import type { JournalEntry } from '../../../shared/protocol.ts';
import type { Me } from './mirror.ts';

type Say = Extract<JournalEntry, { kind: 'say' }>;

/** A message somebody else wrote. */
export const fromOther = (e: JournalEntry, me: Me): e is Say =>
  e.kind === 'say' && !isMark(e) && !(e.role === 'gm' ? me.role === 'gm' : me.role === 'player' && sameName(e.by, me.name));
/** A message for this viewer alone, or for a few with him: the GM's to a player, a player's to the GM or to this player. */
export const isPrivate = (e: JournalEntry, me: Me): e is Say => fromOther(e, me) && (e.to === 'gm' || (e.to === 'player' && me.role === 'player'));

/** A picture or a text the GM showed to the players: over the whole page, unless the page was away (`Unread.seen`). */
const shownTo = (e: JournalEntry, me: Me): boolean => e.kind === 'picture' && me.role !== 'gm';

/** Only a player has a name to keep apart: the GM and the watchers of a browser are one each. */
export const readKey = (me: Me): string => `dnd3d-journal-read:${me.role}${me.role === 'player' ? `:${nameKey(me.name)}` : ''}`;

export interface Unread {
  count(): number;
  /** Counts again: the lines or the viewer changed. */
  update(): void;
  /** This line came as the page was there: the picture lies over it, and a reload does not count it either. */
  seen(e: JournalEntry): void;
  /** Everything there is has been read. */
  read(): void;
}

export function createUnread(o: {
  entries(): readonly JournalEntry[];
  me(): Me;
  prefs: { get(key: string): string | null; set(key: string, value: string | null): void };
  changed(count: number): void;
}): Unread {
  let key: string | null = null;
  /** The time of the last message read, in this browser. */
  let mark = 0;
  /** What was read on this page: the lines that come with a name taken now are told from them. */
  let ids = new Set<string>();
  let count = 0;
  /** The time of the last picture shown over this browser's page. */
  let shown = 0;
  const shownKey = (): string => `${key!}:shown`;

  const stored = (): number | null => {
    const raw = o.prefs.get(key!);
    const at = raw === null ? NaN : Number(raw);
    return Number.isFinite(at) ? at : null;
  };
  const keep = (at: number): void => {
    mark = at;
    o.prefs.set(key!, String(at));
  };
  const last = (): number | null => {
    const says = o.entries().filter((e) => e.kind === 'say' || e.kind === 'picture');
    return says.at(-1)?.at ?? null;
  };

  /** The viewer of this moment; a browser that never showed him the journal starts at his first private line, not at an evening of old talk. */
  function follow(): Me {
    const me = o.me();
    const now = readKey(me);
    const known = now === key;
    key = now;
    if (!known) shown = Number(o.prefs.get(shownKey())) || 0;
    const at = stored();
    if (at !== null) mark = known ? Math.max(mark, at) : at;
    else if (!known) {
      const first = o.entries().find((e) => isPrivate(e, me) && !ids.has(e.id));
      keep(first ? first.at - 1 : last() ?? 0);
    }
    return me;
  }
  function tell(n: number): void {
    if (n === count) return;
    count = n;
    o.changed(n);
  }

  return {
    count: () => count,
    update() {
      const me = follow();
      tell(o.entries().filter((e) => (fromOther(e, me) || (shownTo(e, me) && e.at > shown)) && e.at > mark && !ids.has(e.id)).length);
    },
    seen(e) {
      follow();
      ids.add(e.id);
      if (e.at <= shown) return;
      shown = e.at;
      o.prefs.set(shownKey(), String(shown));
    },
    read() {
      follow();
      ids = new Set(o.entries().map((e) => e.id));
      const at = last();
      if (at !== null && at > mark) keep(at);
      tell(0);
    },
  };
}
