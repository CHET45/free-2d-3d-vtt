// What is written to the table and not sent yet, kept by the browser tab: the page loads anew at every move to another
// scene, in the middle of a word or with the message on its way.

import { t } from '../../../shared/i18n.ts';
import { nameKey } from '../../../shared/ids.ts';
import type { DiaryEntry, Id } from '../../../shared/model.ts';
import type { JournalEntry, SayTo } from '../../../shared/protocol.ts';
import type { StoreDeps } from './store.ts';

const KEY = 'dnd3d-draft';
/** So many who wrote in one tab are remembered, the newest. */
const WRITERS = 8;

/** What each who wrote in this tab has left there, the newest last. */
function leftBy(tab: StoreDeps['tab'], key: string): Map<string, unknown> {
  try {
    const v = JSON.parse(tab.get(key) ?? 'null') as { by?: unknown; who?: unknown } | null;
    if (Array.isArray(v?.by)) return new Map(v.by.filter((x): x is [string, unknown] => Array.isArray(x) && typeof x[0] === 'string'));
    // kept by a page of before: of one writer alone
    return new Map(typeof v?.who === 'string' ? [[v.who, v]] : []);
  } catch {
    return new Map();
  }
}

function leave(tab: StoreDeps['tab'], key: string, who: string, what: object | null): void {
  const by = leftBy(tab, key);
  by.delete(who);
  if (what !== null) by.set(who, what);
  tab.set(key, by.size === 0 ? null : JSON.stringify({ by: [...by].slice(-WRITERS) }));
}

export interface Draft {
  text: string;
  to: SayTo;
  names: string[];
  /** It was on its way: its request id, the newest line of the journal then ('' for none), and its words when a command stands before them. */
  sent?: { rid: string; after: string; words?: string };
}

const isDraft = (v: Partial<Draft> | null): v is Draft => typeof v === 'object' && v !== null && typeof v.text === 'string' && v.text !== ''
  && ['all', 'gm', 'player'].includes(v.to as string) && Array.isArray(v.names) && v.names.every((n) => typeof n === 'string')
  && (v.sent === undefined || (typeof v.sent?.rid === 'string' && typeof v.sent.after === 'string' && ['undefined', 'string'].includes(typeof v.sent.words)));

/** Who writes in this tab: the role too, the GM has no name. */
export const writer = (me: { role: string; name: string }): string => JSON.stringify([me.role, me.role === 'player' ? nameKey(me.name) : '']);

/**
 * `who`: each who plays in the tab has a draft of his own. The fields of the page follow the player: after another name,
 * without a reload, they start with that one's (topic 'me' of the store).
 */
export function keepDraft(tab: StoreDeps['tab'], who: string, draft: Draft | null): void {
  leave(tab, KEY, who, draft === null || draft.text.trim() === '' ? null : draft);
}

export function readDraft(tab: StoreDeps['tab'], who: string): Draft | null {
  const v = (leftBy(tab, KEY).get(who) ?? null) as Partial<Draft> | null;
  return isDraft(v) ? { text: v.text, to: v.to, names: v.names, ...(v.sent ? { sent: v.sent } : {}) } : null;
}

/** The message came after all: a line of its sender with its words, later than the newest one of when it was sent. */
export function arrived(draft: Draft, lines: readonly JournalEntry[], own: (e: JournalEntry) => boolean): boolean {
  if (draft.sent === undefined) return false;
  const { after, words = draft.text.trim() } = draft.sent;
  const from = lines.findIndex((e) => e.id === after) + 1;
  // that line is gone from the journal: which ones are later nobody can say, and an older «ок» is not this one
  if (from === 0 && after !== '') return false;
  return lines.slice(from).some((e) => e.kind === 'say' && e.text === words && own(e));
}

const LINE_KEY = 'dnd3d-quick';
/** The quick lines begun for the diaries, one of each character. `sent`: how many such lines its diary had as it was sent. */
type Lines = Record<Id, { text: string; sent?: number }>;

function linesOf(tab: StoreDeps['tab'], who: string): Lines {
  const v = leftBy(tab, LINE_KEY).get(who) as { lines?: Lines } | null | undefined;
  return typeof v?.lines === 'object' && v.lines !== null ? v.lines : {};
}

const alike = (diary: readonly DiaryEntry[], raw: string): number => {
  const text = raw.trim().replace(/\s+/g, ' ');
  return diary.reduce((n, e) => n + e.quick.filter((q) => q.text === text).length, 0);
};

/** `sentInto`: the line goes to the server now, this is the diary without it. */
export function keepLine(tab: StoreDeps['tab'], who: string, char: Id, text: string, sentInto?: readonly DiaryEntry[]): void {
  const { [char]: _, ...lines } = linesOf(tab, who);
  if (text.trim() !== '') lines[char] = { text, ...(sentInto ? { sent: alike(sentInto, text) } : {}) };
  leave(tab, LINE_KEY, who, Object.keys(lines).length === 0 ? null : { lines });
}

/** '' without one, and when the line under way as the page went is in the diary after all. */
export function readLine(tab: StoreDeps['tab'], who: string, char: Id, diary: readonly DiaryEntry[]): string {
  const line = linesOf(tab, who)[char];
  if (typeof line?.text !== 'string') return '';
  if (line.sent === undefined || alike(diary, line.text) <= line.sent) return line.text;
  keepLine(tab, who, char, '');
  return '';
}

/** Enter was pressed while the name was changing, and the page is another player's now: the field emptied, nothing went. */
export const leftBehind = (from: string, now: string): string => t`Не отправлено: здесь теперь ${now}. Написанное ждёт в этой вкладке под именем «${from}»`;

/** The one who wrote as `from` is `to` from now on, by a name put right: what he began goes along. */
export function moveDrafts(tab: StoreDeps['tab'], from: string, to: string): void {
  const draft = leftBy(tab, KEY).get(from);
  if (draft !== undefined) {
    leave(tab, KEY, from, null);
    leave(tab, KEY, to, draft as object);
  }
  const lines = linesOf(tab, from);
  if (Object.keys(lines).length === 0) return;
  leave(tab, LINE_KEY, from, null);
  leave(tab, LINE_KEY, to, { lines: { ...linesOf(tab, to), ...lines } });
}
