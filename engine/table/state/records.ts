// The records of a page (spec «Записи»): which diary entry is the session being played, the ops of the quick note and
// of «Записать», mentions with «@», and the words the tab «Записи» shows. Pure: no DOM, no three.js.
//
// There is no session number anywhere else: a session is the diary's. The entry of the session being played is the
// newest one dated today, or one written into within SESSION_GAP_MS (an evening that goes past midnight); a quick line
// with none of them makes the next entry, numbered after the highest number the viewer gets.

import { faceNumber, numberOf } from '../../../shared/encounter.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId, Bonus, DiaryEntry, Id, Page, Person, Vis } from '../../../shared/model.ts';
import type { SheetOp } from '../../../shared/protocol.ts';
import { SKILLS } from '../../../shared/sheet.ts';
import type { MagicWords } from './magic.ts';
import { t } from '../../../shared/i18n.ts';

/** How long after its last quick line an entry is still the session's. */
export const SESSION_GAP_MS = 12 * 60 * 60 * 1000;

const MONTHS = [t('января'), t('февраля'), t('марта'), t('апреля'), t('мая'), t('июня'), t('июля'), t('августа'), t('сентября'), t('октября'), t('ноября'), t('декабря')];
const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar day of a moment: «2026-11-17». */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** «15 ноября» for a day as localDay writes it; anything typed by hand stays as typed. */
export function dayLabel(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month}` : date;
}

/** «21:31», local time. */
export function clockTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Characters of what tells one card from another of the same name. */
const HINT = 60;
const sessionWord = (n: number | null) => (n === null ? '' : t`Сессия ${n}`);

/** «Сессия 4 · 15 ноября»; an own title stands between them. */
export function entryHead(e: Pick<DiaryEntry, 'session' | 'title' | 'date'>): string {
  const s = sessionWord(e.session);
  const title = e.title.trim();
  const parts = [s, title && title !== s ? title : '', dayLabel(e.date.trim())].filter(Boolean);
  return parts.length ? parts.join(' · ') : t('Запись без номера');
}

/** The latest entry of the campaign session among those the viewer gets; without a setting, the diary/date fallback. */
export function currentEntry(diary: readonly DiaryEntry[], now: number, campaignSession?: number): DiaryEntry | null {
  const today = localDay(now);
  for (let i = diary.length - 1; i >= 0; i--) {
    const e = diary[i];
    if (campaignSession !== undefined) {
      if (e.session === campaignSession) return e;
      continue;
    }
    const last = e.quick.length ? e.quick[e.quick.length - 1].at : null;
    if (e.date === today || (last !== null && now - last <= SESSION_GAP_MS)) return e;
  }
  return null;
}

/** A new entry takes the campaign number when set; legacy settings fall back to one past the highest diary number. */
export function nextSession(diary: readonly DiaryEntry[], campaignSession?: number): number {
  if (campaignSession !== undefined) return campaignSession;
  let top = 0;
  for (const e of diary) if (e.session !== null && e.session > top) top = e.session;
  return Math.min(top + 1, LIMITS.session[1]);
}

/** The campaign number when set; legacy settings take the current entry's number, or the one its entry will take. */
export function sessionNow(diary: readonly DiaryEntry[], now: number, campaignSession?: number): number {
  return campaignSession ?? currentEntry(diary, now)?.session ?? nextSession(diary);
}

/** A new entry of a diary for the session `session`, dated today; its title is left to the writer. `vis` absent: the server's default. */
export function newEntry(id: Id, session: number, now: number, vis?: Vis): Extract<SheetOp, { op: 'add'; list: 'diary' }>['item'] {
  const item: Extract<SheetOp, { op: 'add'; list: 'diary' }>['item'] = { id, session, date: localDay(now), title: '', text: '', quick: [] };
  if (vis !== undefined) item.vis = vis;
  return item;
}

/**
 * The edit of a quick line: appended to the entry of the session being played, or to a new entry made in the same edit.
 * `only` narrows it to entries of that visibility, and a new entry takes it: a player's page passes 'me', so that a line
 * typed as a private note never lands in an entry the GM or the party reads; the GM's page passes the readers he picked
 * (by default 'me', his own). A new entry takes the session's number. A full entry takes no more lines.
 * null: nothing to write.
 */
export function quickOps(
  diary: readonly DiaryEntry[], raw: string, now: number, newId: () => Id, only?: Vis, campaignSession?: number,
): { ops: SheetOp[]; session: number; entry: Id } | null {
  const text = raw.trim().replace(/\s+/g, ' ').slice(0, LIMITS.quickLine);
  if (!text) return null;
  const cur = currentEntry(diary.filter((e) => (only === undefined || e.vis === only) && e.quick.length < LIMITS.quickLines), now, campaignSession);
  if (cur) return { ops: [{ op: 'quick', id: cur.id, text }], session: cur.session ?? nextSession(diary), entry: cur.id };
  const id = newId();
  const session = sessionNow(diary, now, campaignSession);
  return { ops: [{ op: 'add', list: 'diary', item: newEntry(id, session, now, only) }, { op: 'quick', id, text }], session, entry: id };
}

/** A figurine as «Записать» looks for its card: `of`: its character's own name; `others`: the names of the other figurines of that character. */
export interface Written { char: Id; name: string; labelled: boolean; of: string; others: readonly string[] }

/**
 * The card a figurine made: the one of its character that carries its name. A figurine with no label of its own takes any card
 * of its character that is not another figurine's: the author may have renamed the card. A name with a number the table gave
 * («Гоблин 2») is another figurine's too, on the scene or not: such a card is asked about (`personsLeft`), not opened.
 */
export function personFor(people: readonly Person[], f: Written): Person | null {
  const cards = people.filter((p) => p.char === f.char);
  return cards.find((p) => p.name === f.name) ?? (f.labelled ? undefined : cards.find((p) => !f.others.includes(p.name) && faceNumber(f.of, p.name) === null)) ?? null;
}

/**
 * The cards of its character that no figurine carries the name of: the figurine may have been renamed since it was written
 * down, and only the author knows. Numbers the table gives do not change into one another: «Гоблин 5» was never «Гоблин 3».
 */
export function personsLeft(people: readonly Person[], f: Written): Person[] {
  const numbered = (name: string): boolean => numberOf(f.of, name === f.of ? null : name) > 0;
  return people.filter((p) => p.char === f.char && !f.others.includes(p.name) && !(f.labelled && numbered(f.name) && numbered(p.name)));
}

/** What tells a card from others of the same name, a line per card: where and when met, the first words of its notes; for cards alike in that too, the place in the list. */
export function personHints(cards: readonly Person[], people: readonly Person[]): string[] {
  const about = cards.map((p) => {
    const words = [personLine(p), p.notes.trim().replace(/\s+/g, ' ')].filter(Boolean).join('. ');
    return words.length > HINT ? `${words.slice(0, HINT).trimEnd()}…` : words;
  });
  return cards.map((p, i) => {
    const same = cards.some((q, j) => j !== i && q.name === p.name && about[j] === about[i]);
    return same ? [t`${people.indexOf(p) + 1}-я в списке`, about[i]].filter(Boolean).join(' · ') : about[i]!;
  });
}

/** The ops of «Записать»: a card with the figurine's name, portrait and character, and the session number. `vis` absent: the server's default. */
export function personOps(src: { char: Id; name: string; portrait: AssetId | null }, session: number | null, id: Id, vis?: Vis): SheetOp[] {
  const name = src.name.trim().slice(0, LIMITS.shortText) || t('Без имени');
  const item: Extract<SheetOp, { op: 'add'; list: 'people' }>['item'] = {
    id, name, portrait: src.portrait, char: src.char, who: '', attitude: 'unknown', met: '', session, notes: '', tags: [],
  };
  if (vis !== undefined) item.vis = vis;
  return [{ op: 'add', list: 'people', item }];
}

/**
 * Who will read a record of that visibility, as a toast says it: a player's own words, or the GM's, who names the owner of
 * the sheet when «ведущему» reaches them (`owner`: the owner's name, null on a sheet nobody owns).
 */
export function readersText(vis: Vis, gm: boolean, owner: string | null): string {
  if (vis === 'party') return t('видят все за столом');
  if (!gm) return vis === 'me' ? t('видите только вы') : t('видите вы и ведущий');
  return vis === 'gm' && owner !== null ? t`видят ведущий и владелец (${owner})` : t('видит только ведущий');
}

/** The line under a card's name: «Сессия 4, двор таверны. Кто это». */
export function personLine(p: Pick<Person, 'session' | 'met' | 'who'>): string {
  const when = [sessionWord(p.session), p.met.trim()].filter(Boolean).join(', ');
  return [when, p.who.trim()].filter(Boolean).join('. ');
}

/** The entries whose text or quick lines name the card with «@Имя» (any case). */
export function mentionsOf(diary: readonly DiaryEntry[], name: string): DiaryEntry[] {
  const at = `@${name.trim().toLocaleLowerCase('ru')}`;
  if (at === '@') return [];
  const has = (s: string) => s.toLocaleLowerCase('ru').includes(at);
  return diary.filter((e) => has(e.text) || e.quick.some((q) => has(q.text)));
}

const TARGETS: Record<Exclude<Bonus['to'], 'ceDc' | 'ceAttack'>, string> = {
  defense: t('Защита'), hpMax: t('макс. хиты'), speed: t('скорость'), initiative: t('инициатива'), save: t('спасбросок'), skill: t('навык'),
  passive: t('пассивная Внимательность'), hit: t('попадание'),
};
const signed = (n: number) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);

/** «Защита +1», «спасбросок ЛОВ +2», «скорость + мод. ЛОВ». */
export function bonusText(b: Bonus, statLabels: readonly string[], magic: MagicWords): string {
  let target = b.to === 'ceDc' ? magic.dc : b.to === 'ceAttack' ? magic.attackIn : TARGETS[b.to] ?? b.to;
  if (b.to === 'save' && b.ref !== null) target = t`спасбросок ${statLabels[Number(b.ref)] ?? ''}`.trim();
  if (b.to === 'skill' && b.ref !== null) target = SKILLS.find((s) => s.id === b.ref)?.label ?? target;
  const parts = [target];
  if (b.n !== 0 || b.stat === null) parts.push(signed(b.n));
  if (b.stat !== null) parts.push(t`+ мод. ${statLabels[b.stat] ?? ''}`.trim());
  return parts.join(' ');
}

/** A piece of a text with mentions: plain text, or «@Имя» that names a card (`name` as the card writes it). */
export type MentionPiece = string | { at: string; name: string };

/**
 * A text cut into plain pieces and mentions of cards: «@» at the start of a word followed by a card's name (any case),
 * the longest name that fits; a name must end where a word does.
 */
export function splitMentions(text: string, names: readonly string[]): MentionPiece[] {
  const sorted = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const lower = text.toLocaleLowerCase('ru');
  const out: MentionPiece[] = [];
  let plain = '';
  let i = 0;
  const wordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
  while (i < text.length) {
    if (text[i] === '@' && !wordChar(text[i - 1])) {
      const hit = sorted.find((n) => lower.startsWith(n.toLocaleLowerCase('ru'), i + 1) && !wordChar(text[i + 1 + n.length]));
      if (hit) {
        if (plain) out.push(plain);
        plain = '';
        out.push({ at: text.slice(i, i + 1 + hit.length), name: hit });
        i += 1 + hit.length;
        continue;
      }
    }
    plain += text[i];
    i++;
  }
  if (plain) out.push(plain);
  return out;
}

/** The page the notes of a version 1 sheet move to (shared/migrate.ts NOTES_PAGE). */
const NOTES_PAGE = { id: 'notes', title: t('Заметки') } as const;

/**
 * Text left in the old notes field moved onto the page «Заметки» (ruling M8), never cut: appended after a blank line to
 * the page this viewer gets while it fits the page's limit, else whole on new pages «Заметки (2)», «Заметки (3)»… (split
 * into whole pages only when the text alone is longer than a page); with no page «Заметки» it becomes that page, as the
 * migration makes it, for the owner and the GM. [] when there is nothing to move; null when the list of pages has no room
 * for what it needs — the move is refused and the old text stays.
 */
export function notesToPage(pages: readonly Page[], notes: string, newId: () => Id): SheetOp[] | null {
  const add = notes.trim();
  if (!add) return [];
  const page = pages.find((p) => p.id === NOTES_PAGE.id);
  if (page) {
    const joined = page.text.trim() ? `${page.text.trimEnd()}\n\n${add}` : add;
    if (joined.length <= LIMITS.pageText) return [{ op: 'patch', list: 'pages', id: page.id, set: { text: joined } }];
  }
  const parts: string[] = [];
  for (let i = 0; i < add.length; i += LIMITS.pageText) parts.push(add.slice(i, i + LIMITS.pageText));
  if (pages.length + parts.length > LIMITS.pages) return null;
  const titles = new Set(pages.map((p) => p.title));
  let n = 1;
  return parts.map((text, i): SheetOp => {
    if (!page && i === 0) return { op: 'add', list: 'pages', item: { id: NOTES_PAGE.id, title: NOTES_PAGE.title, text, vis: 'gm' } };
    do n++; while (titles.has(`${NOTES_PAGE.title} (${n})`));
    return { op: 'add', list: 'pages', item: { id: newId(), title: `${NOTES_PAGE.title} (${n})`, text, vis: 'gm' } };
  });
}
