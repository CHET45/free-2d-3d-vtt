// Schema versions of the stored files. A file without "v" is version 1; a newer one than the code knows is not loaded.

import { isPlainObject } from './checkers.ts';
import type { Issue } from './issue.ts';
import { LIMITS } from './limits.ts';
import type { Collection } from './model.ts';
import { objectsToV2 } from './objects/to-v2.ts';
import { baseDefense } from './sheet-calc.ts';

export type { Collection } from './model.ts';

/**
 * The version the code writes. `state` is 2: the first one also held the players' dolls. `characters` is 2: the sheet of
 * interface v2. `objects` is 2: the behaviours of a record live under `traits` (shared/objects/to-v2.ts).
 */
export const SCHEMA: Record<Collection, number> = { characters: 2, abilities: 1, settings: 1, tables: 1, assets: 1, state: 2, objects: 2, players: 1, masks: 1, walls: 1, sketches: 1, encounters: 1 };

/**
 * The relay state before the table kept what is shown as a map by id, next to the dolls and the raised props.
 * The dolls are gone, props are never stored, and what is shown is a list.
 */
function stateToV2(raw: Record<string, unknown>): Record<string, unknown> {
  const next = { ...raw };
  delete next.tokens;
  delete next.props;
  if (isPlainObject(next.reveals)) next.reveals = Object.values(next.reveals);
  return next;
}

/** The page the notes of a version 1 sheet move to. */
export const NOTES_PAGE = { id: 'notes', title: 'Заметки' } as const;

const has = (raw: Record<string, unknown>, key: string) => Object.hasOwn(raw, key) && raw[key] !== undefined;

/** The bottom panel that holds `n` cells: six wide as the mockup starts, wider when four rows of six are not enough. */
export function barSize(n: number): { rows: number; cols: number } {
  const cols = Math.max(6, Math.ceil(n / 4));
  return { rows: Math.min(4, Math.max(1, Math.ceil(n / cols))), cols };
}

/** «2 ур., разведчик» or «12 уровень»: the level a version 1 subtitle starts with, 1..20; null when it starts with none. */
export function levelOfSubtitle(subtitle: unknown): number | null {
  if (typeof subtitle !== 'string') return null;
  const m = /^\s*(\d{1,2})\s*ур(?:\.|овень|,|\s|$)/u.exec(subtitle);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 20 ? n : null;
}

/** What version 1 showed as Defense: the file's number, 10 (BLANK.defense) for none. */
const shownDefense = (raw: Record<string, unknown>): unknown => (has(raw, 'defense') ? raw.defense : 10);

/**
 * Защита as sheet-calc.ts computes it for a version 1 file, which has no bonuses and no replacement (baseDefense). null when
 * the stats are not six whole numbers the reader takes.
 */
function computedDefense(raw: Record<string, unknown>): number | null {
  const s = raw.stats;
  const ok = Array.isArray(s) && s.length === 6 && s.every((n) => Number.isInteger(n) && n >= LIMITS.stat[0] && n <= LIMITS.stat[1]);
  return ok ? baseDefense(s as number[]) : null;
}

/**
 * The sheet of version 2 (spec «Файл персонажа»), with no number changed: the old Defense stays the final number — as the
 * manual replacement of Защита when it is not what the calculation gives (otherwise Защита is computed
 * and follows Ловкость) —, the notes move to the page «Заметки» (read by the owner and the GM, as the
 * notes were), the order of the abilities becomes the cells of the bottom panel, every counter is on the panel. Without
 * a reset choice, PE resets on long rest and other counters only by hand. The level is taken from a subtitle that starts
 * with it. Everything else new takes the parser's blanks.
 * A member the file already has is left to the parser.
 */
function characterToV2(raw: Record<string, unknown>): Record<string, unknown> {
  const next = { ...raw };
  const shown = shownDefense(raw);
  if (!has(raw, 'overrides') && typeof shown === 'number' && shown !== computedDefense(raw)) next.overrides = { defense: shown };
  if (!has(raw, 'records')) {
    const notes = typeof raw.notes === 'string' ? raw.notes : '';
    const pages = notes === '' ? [] : [{ id: NOTES_PAGE.id, title: NOTES_PAGE.title, text: notes, vis: 'gm' }];
    // an empty inventory, in which the owner's items will be private and the GM's for him (invVis)
    next.records = { people: [], diary: [], inventory: { vis: {}, items: [] }, pages };
    if (pages.length > 0) next.notes = '';
  }
  if (!has(raw, 'bar') && Array.isArray(raw.abilities)) {
    const ids: unknown[] = raw.abilities;
    next.bar = { ...barSize(ids.length), cells: ids.map((id) => ({ kind: 'technique', id })) };
  }
  if (isPlainObject(raw.vitals) && Array.isArray(raw.vitals.counters)) {
    const counters: unknown[] = raw.vitals.counters;
    next.vitals = {
      ...raw.vitals,
      counters: counters.map((c) => (isPlainObject(c) ? {
        ...c, reset: c.reset ?? (c.id === 'proklyataya-energiya' ? 'long' : 'none'), pinned: c.pinned ?? true,
      } : c)),
    };
  }
  if (!has(raw, 'level')) {
    const level = levelOfSubtitle(raw.subtitle);
    if (level !== null) next.level = level;
  }
  return next;
}

/**
 * MIGRATIONS[c][n - 1] turns version n into n + 1. A step takes any object, leaves it untouched and never
 * throws: what it cannot make sense of it passes on for the parser to refuse.
 */
export const MIGRATIONS: Record<Collection, ReadonlyArray<(raw: Record<string, unknown>) => Record<string, unknown>>> = {
  characters: [characterToV2],
  abilities: [],
  settings: [],
  tables: [],
  assets: [],
  state: [stateToV2],
  objects: [objectsToV2],
  players: [],
  masks: [],
  walls: [],
  sketches: [],
  encounters: [],
};

function refused(msg: string, hint: string): { ok: false; issue: Issue } {
  return { ok: false, issue: { path: '/v', code: 'version', msg, level: 'error', hint } };
}

/**
 * Upgrades a raw object in memory to SCHEMA[c]; `from` is the version it had. An object that is already
 * current comes back as it is. A 'version' issue when the file is newer than the code.
 */
export function migrate(
  c: Collection,
  raw: Record<string, unknown>,
): { ok: true; raw: Record<string, unknown>; from: number } | { ok: false; issue: Issue } {
  const current = SCHEMA[c];
  const from = raw.v === undefined ? 1 : raw.v;
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 1) {
    return refused('версия файла должна быть целым числом от 1', `сейчас пишется "v": ${current}`);
  }
  if (from > current) return refused('файл создан более новой версией', `эта версия читает файлы до "v": ${current}`);
  if (from === current) return { ok: true, raw, from };
  let next = raw;
  for (let v = from; v < current; v++) next = MIGRATIONS[c][v - 1](next);
  return { ok: true, raw: { ...next, v: current }, from };
}
