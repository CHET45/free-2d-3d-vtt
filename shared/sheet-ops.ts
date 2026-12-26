// The ops of the sheet of version 2 as pure steps: the server applies them to a character, a page to its view of one
// (an optimistic edit). Nothing here writes to what it is given. Who may send which op: `sheetOpClass`, judged by the
// server's char:patch with the access levels of version 1 — 'play' what a sheet lock leaves open, 'sheet' what it closes.

import { cellKey, clearCell, fitBar, placeCell } from './bar.ts';
import { withCondition } from './conditions.ts';
import { nameKey } from './ids.ts';
import { LIMITS } from './limits.ts';
import type { BioBlock, Character, DiaryEntry, Id, Item, Page, Person, Vis, Visible } from './model.ts';
import { applyRest } from './rest.ts';
import { fitAuthors, GM_AUTHOR, gmVisAllowed, invVis } from './sheet.ts';
import type { ErrCode, SheetElements, SheetList, SheetOp, SheetSet } from './protocol.ts';
import { t } from './i18n.ts';

/**
 * The members ops read and write: a character, or a view of one with a sheet (the GM's view lacks what is 'me'). `owner`,
 * where given, keeps the owner's choice for the inventory when other authors' choices make way (fitAuthors).
 */
export type SheetData = Pick<
  Character,
  | 'vitals' | 'level' | 'class' | 'origin' | 'profession' | 'ceAbility' | 'saves' | 'skills' | 'customSkills' | 'overrides' | 'conditions'
  | 'deathSaves' | 'attacks' | 'features' | 'sections' | 'wealth' | 'bio' | 'dice' | 'bar' | 'records'
> & { owner?: string | null };

/**
 * Who sends the ops: the nameKey of the character's owner, or null for the game master. A private ('me') element belongs to
 * its author: the GM, and an owner who is not its author, never get it.
 */
export type SheetWho = string | null;

/**
 * 'play': changed in «Игра», open while the GM has locked the sheets. 'sheet': changed in «Правка», closed by the lock.
 * 'gm': the GM alone (an item's ability: techniques are the GM's to give).
 */
export type SheetOpClass = 'play' | 'sheet' | 'gm';

const PLAY_SET: ReadonlySet<keyof SheetSet> = new Set<keyof SheetSet>(['conditions', 'deathSaves', 'bar', 'inventoryVis']);
const STRUCTURE: ReadonlySet<SheetList> = new Set<SheetList>(['customSkills', 'attacks', 'features', 'sections', 'bio']);
/** Members of a patch that are play in a list that is otherwise structure, and the reverse. */
const BIO_PLAY = new Set(['text', 'vis']);
const ITEM_SHEET = new Set(['bonuses', 'attack', 'counter']);

const rank = (a: SheetOpClass, b: SheetOpClass): SheetOpClass => (a === 'gm' || b === 'gm' ? 'gm' : a === 'sheet' || b === 'sheet' ? 'sheet' : 'play');

/** The class of the members of an item an op writes. */
function itemClass(fields: Record<string, unknown>): SheetOpClass {
  let c: SheetOpClass = 'play';
  for (const key of Object.keys(fields)) {
    if (fields[key] === undefined) continue;
    if (key === 'ability') c = rank(c, 'gm');
    else if (ITEM_SHEET.has(key)) c = rank(c, 'sheet');
  }
  return c;
}

/** How much an op changes: see SheetOpClass. */
export function sheetOpClass(op: SheetOp): SheetOpClass {
  switch (op.op) {
    case 'set':
      return (Object.keys(op.set) as Array<keyof SheetSet>).every((k) => op.set[k] === undefined || PLAY_SET.has(k)) ? 'play' : 'sheet';
    case 'skill':
    case 'override':
      return 'sheet';
    case 'counter':
      return op.reset !== undefined ? 'sheet' : 'play';
    case 'quick':
    case 'rest':
    case 'condition':
    case 'cell':
      return 'play';
    case 'add':
      if (op.list === 'items') {
        const it = op.item as Partial<Item>;
        return itemClass({
          bonuses: it.bonuses && it.bonuses.length > 0 ? it.bonuses : undefined,
          attack: it.attack ?? undefined,
          ability: it.ability ?? undefined,
          counter: it.counter ?? undefined,
        });
      }
      return STRUCTURE.has(op.list) ? 'sheet' : 'play';
    case 'patch':
      if (op.list === 'items') return itemClass(op.set as Record<string, unknown>);
      if (op.list === 'bio') return Object.keys(op.set).every((k) => BIO_PLAY.has(k)) ? 'play' : 'sheet';
      return STRUCTURE.has(op.list) ? 'sheet' : 'play';
    default:
      return STRUCTURE.has(op.list) ? 'sheet' : 'play';
  }
}

/** The class of a list of ops: the highest of them. */
export function sheetOpsClass(ops: readonly SheetOp[]): SheetOpClass {
  return ops.reduce<SheetOpClass>((c, op) => rank(c, sheetOpClass(op)), 'play');
}

/** What the owner of a character may send: never a GM op, nothing of «Правка» while the sheets are locked. null: allowed. */
export function sheetOpsRefusal(who: SheetWho, ops: readonly SheetOp[], lockSheets: boolean): ErrCode | null {
  if (who === null) return null;
  const c = sheetOpsClass(ops);
  if (c === 'gm') return 'forbidden';
  return c === 'sheet' && lockSheets ? 'locked' : null;
}

/** What the ops take from outside: ids and the clock. */
export interface SheetEnv { newId(): Id; now(): number }

export type SheetResult<T> = { ok: true; next: T } | { ok: false; code: ErrCode; path: string; msg: string };

type AnyElement = SheetElements[SheetList];
const LIST_MAX: Record<SheetList, number> = {
  customSkills: LIMITS.customSkills, attacks: LIMITS.attacks, features: LIMITS.features, sections: LIMITS.sections,
  bio: LIMITS.bioBlocks, people: LIMITS.people, diary: LIMITS.diary, items: LIMITS.items, pages: LIMITS.pages,
};
const HAS_VIS: ReadonlySet<SheetList> = new Set<SheetList>(['bio', 'people', 'diary', 'pages']);

export function listOf(c: SheetData, l: SheetList): AnyElement[] {
  switch (l) {
    case 'people': case 'diary': case 'pages': return c.records[l];
    case 'items': return c.records.inventory.items;
    default: return c[l];
  }
}

function withList<T extends SheetData>(c: T, l: SheetList, list: AnyElement[]): T {
  switch (l) {
    case 'people': return { ...c, records: { ...c.records, people: list as Person[] } };
    case 'diary': return { ...c, records: { ...c.records, diary: list as DiaryEntry[] } };
    case 'pages': return { ...c, records: { ...c.records, pages: list as Page[] } };
    case 'items': return { ...c, records: { ...c.records, inventory: { ...c.records.inventory, items: list as Item[] } } };
    case 'bio': return { ...c, bio: list as BioBlock[] };
    default: return { ...c, [l]: list };
  }
}

/** Whether `who` gets a block or an element: what is 'me' only its author does (the GM's own: by GM_AUTHOR). */
const mine = (e: Visible, who: SheetWho): boolean => e.vis !== 'me' || e.by === (who ?? GM_AUTHOR);

/** Whether `who` gets the element: nobody but its author gets what is 'me'; an item, by its author's visibility. */
function seen(c: SheetData, l: SheetList, e: AnyElement, who: SheetWho): boolean {
  if (l === 'items') {
    const item = e as Item;
    return invVis(c.records.inventory, item.by) !== 'me' || (who !== null && item.by === who);
  }
  return !HAS_VIS.has(l) || mine(e as Visible, who);
}

/** A visibility as stored: 'me' carries its author (the GM: GM_AUTHOR), every other visibility none. */
function stamped(vis: Vis, who: SheetWho): Visible {
  return vis === 'me' ? { vis, by: who ?? GM_AUTHOR } : { vis };
}

/** Drops the author when the visibility is not 'me' any more. */
function withVis<T extends Visible>(e: T, v: Visible): T {
  const out = { ...e, vis: v.vis };
  if (v.by === undefined) delete out.by;
  else out.by = v.by;
  return out;
}

/**
 * Applies `ops` in order: all or nothing. `newId` makes the id of an added element the sender did not name. A private
 * element exists only for its author: the GM, and an owner who did not write it, cannot reach it (patch: not-found,
 * remove: the same, order: it keeps its place, an id they name that it holds: another id). What is made 'me' becomes its
 * writer's: an owner's, or the GM's own (GM_AUTHOR), which only he reads. Ruling M10: on a sheet with an owner the GM
 * changes the visibility of nothing he did not write but a narrowing «партии» → «ведущему» (gmVisAllowed).
 */
export function applySheetOps<T extends SheetData>(
  c: T, ops: readonly SheetOp[], who: SheetWho, env: SheetEnv, path = '/ops',
): SheetResult<T> {
  let next = c;
  /** What the request removed already: said twice in one request, it is removed once. */
  const gone = new Set<string>();
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const r = applyOne(next, op, who, env, `${path}/${i}`);
    if (op.op === 'remove') {
      if (!r.ok && gone.has(`${op.list}/${op.id}`)) continue;
      gone.add(`${op.list}/${op.id}`);
    }
    if (!r.ok) return r;
    next = r.next;
  }
  return { ok: true, next };
}

const no = (code: ErrCode, path: string, msg: string): { ok: false; code: ErrCode; path: string; msg: string } => ({ ok: false, code, path, msg });

function applyOne<T extends SheetData>(c: T, op: SheetOp, who: SheetWho, env: SheetEnv, path: string): SheetResult<T> {
  const gmMe = (vis: Vis | undefined) => who === null && vis === 'me';
  const owned = c.owner !== undefined && c.owner !== null;
  // a write that adds an author of the inventory stays within what the file's reader allows
  const keep = [who ?? '', ...(c.owner === undefined || c.owner === null ? [] : [nameKey(c.owner)])];
  const tooMany = () => no('limit', path, t`авторов в инвентаре не больше ${LIMITS.inventoryAuthors}`);
  switch (op.op) {
    case 'set': {
      const s = op.set;
      if (s.inventoryVis !== undefined && gmMe(s.inventoryVis)) {
        return no('forbidden', `${path}/set/inventoryVis`, t('видимость «только мне» выбирает только владелец'));
      }
      const next: T = { ...c };
      for (const key of ['level', 'class', 'origin', 'profession', 'ceAbility', 'wealth'] as const) {
        if (s[key] !== undefined) (next as SheetData)[key] = s[key] as never;
      }
      if (s.saves !== undefined) next.saves = [...s.saves];
      if (s.conditions !== undefined) next.conditions = structuredClone(s.conditions);
      if (s.deathSaves !== undefined) next.deathSaves = { ...s.deathSaves };
      if (s.dice !== undefined) next.dice = { ...s.dice };
      if (s.bar !== undefined) next.bar = structuredClone(s.bar);
      // the sender's own choice for their items; every other author's stays
      if (s.inventoryVis !== undefined) {
        const inv = c.records.inventory;
        const fitted = fitAuthors({ vis: { ...inv.vis, [who ?? '']: s.inventoryVis }, items: inv.items }, keep);
        if (fitted === null) return tooMany();
        next.records = { ...c.records, inventory: fitted };
      }
      return { ok: true, next };
    }
    case 'cell': {
      const cells = c.bar.cells;
      const now = cells[op.at] ?? null;
      const key = (x: typeof now) => (x === null ? '' : cellKey(x));
      if (key(now) !== key(op.was)) return no('conflict', `${path}/was`, t('ячейку уже изменили: панель обновится'));
      const next = op.cell === null ? clearCell(cells, op.at) : placeCell(cells, op.cell, op.at);
      return { ok: true, next: { ...c, bar: fitBar(next, c.bar) } };
    }
    case 'skill': {
      const skills = { ...c.skills };
      if (op.prof === 0) delete skills[op.id];
      else skills[op.id] = op.prof;
      return { ok: true, next: { ...c, skills } };
    }
    case 'override': {
      const overrides = { ...c.overrides };
      if (op.value === null) delete overrides[op.key];
      else overrides[op.key] = op.value;
      if (Object.keys(overrides).length > LIMITS.overrides) return no('limit', path, t`ручных замен не больше ${LIMITS.overrides}`);
      return { ok: true, next: { ...c, overrides } };
    }
    case 'counter': {
      const at = c.vitals.counters.findIndex((x) => x.id === op.id);
      if (at < 0) return no('not-found', `${path}/id`, t('такого счётчика нет'));
      const counters = [...c.vitals.counters];
      const one = { ...counters[at] };
      if (op.reset !== undefined) one.reset = op.reset;
      if (op.pinned !== undefined) one.pinned = op.pinned;
      counters[at] = one;
      return { ok: true, next: { ...c, vitals: { ...c.vitals, counters } } };
    }
    case 'rest': {
      const counters = applyRest(c.vitals.counters, op.kind);
      return { ok: true, next: counters === c.vitals.counters ? c : { ...c, vitals: { ...c.vitals, counters } } };
    }
    case 'condition': {
      const r = withCondition(c.conditions, op.id, op.set);
      if (!r.ok) return no('limit', path, r.msg);
      return { ok: true, next: r.list === c.conditions ? c : { ...c, conditions: r.list } };
    }
    case 'quick': {
      const at = c.records.diary.findIndex((x) => x.id === op.id && seen(c, 'diary', x, who));
      if (at < 0) return no('not-found', `${path}/id`, t('такой записи дневника нет'));
      const entry = c.records.diary[at];
      if (entry.quick.length >= LIMITS.quickLines) return no('limit', path, t`строк быстрой записи не больше ${LIMITS.quickLines}`);
      const diary = [...c.records.diary];
      diary[at] = { ...entry, quick: [...entry.quick, { at: env.now(), text: op.text }] };
      return { ok: true, next: { ...c, records: { ...c.records, diary } } };
    }
    case 'add': {
      const list = listOf(c, op.list);
      // what the sender does not get is not counted: the refusal would tell that it exists. The file's size bounds the whole
      if (list.filter((x) => seen(c, op.list, x, who)).length >= LIST_MAX[op.list]) return no('limit', path, t`не больше ${LIST_MAX[op.list]}`);
      const item = { ...(structuredClone(op.item) as Record<string, unknown>) };
      if (HAS_VIS.has(op.list)) {
        Object.assign(item, stamped((item.vis as Vis | undefined) ?? (who === null ? 'gm' : 'me'), who));
        if (item.vis !== 'me') delete item.by;
      } else {
        delete item.vis;
        delete item.by;
        // an item is its adder's, under the adder's visibility for the inventory
        if (op.list === 'items') item.by = who ?? '';
      }
      let id = item.id as Id | undefined;
      if (id !== undefined && list.some((x) => x.id === id && seen(c, op.list, x, who))) return no('bad-input', `${path}/item/id`, t('такой id уже есть'));
      // an id held by an element the sender does not get is replaced quietly: the refusal would tell that it exists
      while (id === undefined || list.some((x) => x.id === id)) id = env.newId();
      delete item.id;
      const element = { id, ...item } as unknown as AnyElement;
      const added = withList(c, op.list, [...list, element]);
      if (op.list !== 'items') return { ok: true, next: added };
      const fitted = fitAuthors(added.records.inventory, keep);
      if (fitted === null) return tooMany();
      return { ok: true, next: { ...added, records: { ...added.records, inventory: fitted } } };
    }
    case 'patch': {
      const list = listOf(c, op.list);
      const at = list.findIndex((x) => x.id === op.id && seen(c, op.list, x, who));
      if (at < 0) return no('not-found', `${path}/id`, t('такого элемента нет'));
      const set = op.set as Record<string, unknown>;
      if (!HAS_VIS.has(op.list) && set.vis !== undefined) return no('bad-input', `${path}/set/vis`, t('у этого элемента нет своей видимости'));
      if (who === null && set.vis !== undefined && !gmVisAllowed(list[at] as Visible, set.vis as Vis, owned)) {
        return no('forbidden', `${path}/set/vis`, t('видимость выбирает автор: ведущий не открывает и не прячет чужую запись'));
      }
      const copy = list.slice();
      const { vis, ...rest } = structuredClone(set) as { vis?: Vis } & Record<string, unknown>;
      let one = { ...list[at], ...rest, id: list[at].id } as AnyElement;
      if (vis !== undefined) one = withVis(one as AnyElement & Visible, stamped(vis, who)) as AnyElement;
      // an item's model is cleared with null and kept absent
      if (op.list === 'items' && (one as Item).thing === null) delete (one as Item).thing;
      copy[at] = one;
      return { ok: true, next: withList(c, op.list, copy) };
    }
    case 'remove': {
      const list = listOf(c, op.list);
      // what the sender does not get stays, and the answer is the one for an element that is not there
      const kept = list.filter((x) => x.id !== op.id || !seen(c, op.list, x, who));
      return kept.length === list.length ? no('not-found', `${path}/id`, t('такого элемента нет')) : { ok: true, next: withList(c, op.list, kept) };
    }
    case 'order': {
      const list = listOf(c, op.list);
      const visible = list.filter((x) => seen(c, op.list, x, who));
      const ids = visible.map((x) => x.id);
      const same = op.ids.length === ids.length && new Set(op.ids).size === ids.length && op.ids.every((id) => ids.includes(id));
      if (!same) return no('bad-input', `${path}/ids`, t('новый порядок должен перечислять те же элементы'));
      const queue = op.ids.map((id) => visible.find((x) => x.id === id)!);
      let k = 0;
      return { ok: true, next: withList(c, op.list, list.map((x) => (seen(c, op.list, x, who) ? queue[k++] : x))) };
    }
  }
}

