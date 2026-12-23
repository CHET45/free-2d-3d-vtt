// The entries of the abilities tab, derived on this page from the GM's ability views and the file problems: the
// server sends no entry of its own (AB2), and a file that never validated exists only as a problem.

import type { Id } from '../../../../shared/model.ts';
import type { FileProblem } from '../../../../shared/protocol.ts';
import type { AbilityGm, AbilityView } from '../../../../shared/view.ts';
import type { Change } from '../../../table/state/mirror.ts';
import type { TableStore } from '../../../table/state/store.ts';
import { t } from '../../../../shared/i18n.ts';

export interface AbilityEntry {
  readonly id: Id;
  /** The version the table plays: the last valid one. Null when the file never validated. */
  readonly ability: AbilityGm | null;
  /** The problems of the file, error level first. */
  readonly problems: readonly FileProblem[];
  /** The file on disk does not validate right now: the inspector is read-only (AB4). */
  readonly broken: boolean;
  /** Relative to campaign/. */
  readonly file: string;
  readonly openRemarks: number;
}

export type GalleryFilter = 'all' | 'draft' | 'approved' | 'changed' | 'remarks' | 'broken';
export const FILTERS: readonly GalleryFilter[] = ['all', 'draft', 'approved', 'changed', 'remarks', 'broken'];
export const FILTER_LABELS: Readonly<Record<GalleryFilter, string>> = {
  all: t('Все'),
  draft: t('Черновики'),
  approved: t('Проверено'),
  changed: t('Изменено после проверки'),
  remarks: t('С замечаниями'),
  broken: t('С ошибкой'),
};

const collator = new Intl.Collator('ru');
const fileOf = (id: Id): string => `abilities/${id}.json`;

/** Also for a file without a valid version: there is nothing to play or to assign. */
export const unusable = (e: AbilityEntry): boolean => e.broken || e.ability === null;

/** Every ability the GM knows of, with the problems of its file; problems of other collections are left out. */
export function deriveEntries(abilities: readonly AbilityView[], problems: readonly FileProblem[]): AbilityEntry[] {
  const byId = new Map<Id, FileProblem[]>();
  for (const p of problems) {
    if (p.entity?.collection !== 'abilities') continue;
    const list = byId.get(p.entity.id) ?? [];
    list.push(p);
    byId.set(p.entity.id, list);
  }
  const entry = (id: Id, a: AbilityGm | null): AbilityEntry => {
    const own = (byId.get(id) ?? []).slice().sort((x, y) => (x.level === y.level ? 0 : x.level === 'error' ? -1 : 1));
    return {
      id,
      ability: a,
      problems: own,
      broken: own.some((p) => p.level === 'error') || a === null,
      file: own[0]?.file ?? fileOf(id),
      openRemarks: a ? a.remarks.filter((r) => !r.done).length : 0,
    };
  };
  const out: AbilityEntry[] = [];
  const seen = new Set<Id>();
  for (const a of abilities) {
    if (a.view !== 'gm' || seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(entry(a.id, a));
  }
  for (const id of byId.keys()) if (!seen.has(id)) out.push(entry(id, null));
  return out;
}

const fold = (s: string): string => s.toLocaleLowerCase('ru').replace(/ё/g, 'е'); // lang: as is

function matches(e: AbilityEntry, query: string): boolean {
  const a = e.ability;
  const words = a ? [a.name, a.id, a.description, a.cost, a.source ?? ''] : [e.id, e.file];
  return words.some((w) => fold(w).includes(query));
}

function keeps(e: AbilityEntry, filter: GalleryFilter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'remarks': return e.openRemarks > 0;
    case 'broken': return unusable(e);
    default: return e.ability?.effective === filter;
  }
}

/** Broken files first, then drafts with open remarks, then by name. */
function rank(e: AbilityEntry): number {
  if (unusable(e)) return 0;
  return e.ability?.effective !== 'approved' && e.openRemarks > 0 ? 1 : 2;
}
export const entryName = (e: AbilityEntry): string => e.ability?.name ?? e.file;

/** Search over name, id, description, cost and source, case-insensitive; then the chip; then the gallery order. */
export function filterEntries(list: readonly AbilityEntry[], query: string, filter: GalleryFilter): AbilityEntry[] {
  const q = fold(query.trim());
  return list
    .filter((e) => keeps(e, filter) && (q === '' || matches(e, q)))
    .sort((x, y) => rank(x) - rank(y) || collator.compare(entryName(x), entryName(y)) || collator.compare(x.id, y.id));
}

export function filterCounts(list: readonly AbilityEntry[]): Record<GalleryFilter, number> {
  const out = { all: 0, draft: 0, approved: 0, changed: 0, remarks: 0, broken: 0 };
  for (const e of list) for (const f of FILTERS) if (keeps(e, f)) out[f]++;
  return out;
}

/** «!» while a file fails validation; else the number of drafts the GM has not opened yet; '' for nothing. */
export function tabBadge(list: readonly AbilityEntry[], seen: ReadonlySet<Id>): string {
  if (list.some((e) => e.problems.some((p) => p.level === 'error'))) return '!';
  const fresh = list.filter((e) => e.ability?.effective === 'draft' && !seen.has(e.id)).length;
  return fresh > 0 ? String(fresh) : '';
}

export interface EntryStore {
  entries(): AbilityEntry[];
  get(id: Id): AbilityEntry | null;
  /** `ids` null: the whole list may have changed. */
  onChange(fn: (ids: Id[] | null) => void): () => void;
  dispose(): void;
}

/** The entries over the table store, derived again only after the abilities or the problems changed. */
export function createEntryStore(store: Pick<TableStore, 'abilities' | 'problems' | 'on'>): EntryStore {
  let cache: AbilityEntry[] | null = null;
  const listeners = new Set<(ids: Id[] | null) => void>();
  const off = store.on(['abilities', 'problems'], (c: Change) => {
    cache = null;
    const ids = c.topic === 'abilities' && c.ids ? [...c.ids] : null;
    for (const fn of [...listeners]) fn(ids);
  });
  const entries = (): AbilityEntry[] => (cache ??= deriveEntries(store.abilities(), store.problems()));
  return {
    entries,
    get: (id) => entries().find((e) => e.id === id) ?? null,
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose() {
      off();
      listeners.clear();
    },
  };
}
