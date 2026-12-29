// The fixed lists of the sheet of version 2 and the rule of who reads a block or an element of records. Pure.

import { isId } from './ids.ts';
import { LIMITS } from './limits.ts';
import type { BioBlock, Item, Records, Vis, Visible } from './model.ts';
import { t } from './i18n.ts';
import type { RollFrom } from './protocol/rolls.ts';

/**
 * The 18 skills of the fifth edition (SRD 5.1, CC-BY-4.0: CREDITS.md), each under its stat (index into `stats`),
 * with the Russian label of the approved mockup. They are public words: the leak phrases of the GM panels are narrowed so
 * that «Скрытность» passes (tools/build.mjs, GM_OBJECT_PHRASES in engine/gm/objects/tab.ts).
 */
export const SKILLS: ReadonlyArray<{ id: string; stat: number; label: string }> = [
  { id: 'athletics', stat: 0, label: t('Атлетика') },
  { id: 'acrobatics', stat: 1, label: t('Акробатика') },
  { id: 'sleight-of-hand', stat: 1, label: t('Ловкость рук') },
  { id: 'stealth', stat: 1, label: t('Скрытность') },
  { id: 'investigation', stat: 3, label: t('Анализ') },
  { id: 'history', stat: 3, label: t('История') },
  { id: 'arcana', stat: 3, label: t('Магия') },
  { id: 'nature', stat: 3, label: t('Природа') },
  { id: 'religion', stat: 3, label: t('Религия') },
  { id: 'perception', stat: 4, label: t('Восприятие') },
  { id: 'survival', stat: 4, label: t('Выживание') },
  { id: 'medicine', stat: 4, label: t('Медицина') },
  { id: 'insight', stat: 4, label: t('Проницательность') },
  { id: 'animal-handling', stat: 4, label: t('Уход за животными') },
  { id: 'performance', stat: 5, label: t('Выступление') },
  { id: 'intimidation', stat: 5, label: t('Запугивание') },
  { id: 'deception', stat: 5, label: t('Обман') },
  { id: 'persuasion', stat: 5, label: t('Убеждение') },
];
const SKILL_IDS = new Set(SKILLS.map((s) => s.id));
export const isSkill = (id: string): boolean => SKILL_IDS.has(id);

/**
 * The range a manual replacement may take: Защита's is the range of `defense` of the file, which holds the final number,
 * so that a replacement is always stored as typed; every other key LIMITS.override.
 */
export const overrideRange = (key: string): readonly [number, number] => (key === 'defense' ? LIMITS.defense : LIMITS.override);

/** Which bonus targets name one of several numbers through `ref`, and what a ref of each may be; the others take ref null. */
export function isBonusRef(to: string, ref: string | null): boolean {
  if (ref === null) return true;
  if (to === 'save') return /^[0-5]$/.test(ref);
  if (to === 'skill') return isSkill(ref) || (ref.startsWith('custom.') && isId(ref.slice(7)));
  if (to === 'hit') return isId(ref);
  return false;
}

/** Computed numbers that take a manual replacement by a fixed key. */
export const OVERRIDE_FIXED: readonly string[] = ['defense', 'initiative', 'passive', 'prof', 'ceDc', 'ceAttack'];

/**
 * A key of `overrides`: one of OVERRIDE_FIXED, `save.N` (N 0..5), `skill.<skill id>`, `custom.<custom skill id>` or
 * `hit.<attack id>`.
 */
export function isOverrideKey(key: string): boolean {
  if (OVERRIDE_FIXED.includes(key)) return true;
  if (/^save\.[0-5]$/.test(key)) return true;
  const dot = key.indexOf('.');
  if (dot < 0) return false;
  const head = key.slice(0, dot);
  const tail = key.slice(dot + 1);
  if (head === 'skill') return isSkill(tail);
  return (head === 'custom' || head === 'hit') && isId(tail);
}

/** A roll of the sheet a cell of the bottom panel names: `stat.N`, `save.N`, `skill.<id>`, `custom.<id>`, `init`, `ce`. */
export function isRollRef(ref: string): boolean {
  if (ref === 'init' || ref === 'ce') return true;
  if (/^(stat|save)\.[0-5]$/.test(ref)) return true;
  if (ref.startsWith('skill.')) return isSkill(ref.slice(6));
  return ref.startsWith('custom.') && isId(ref.slice(7));
}

/** A roll the GM may ask of several players at once: one every sheet has, so no own skill and no spell attack. */
export const isAskRow = (ref: string): boolean => isRollRef(ref) && ref !== 'ce' && !ref.startsWith('custom.');

/** The stats in the genitive, as a check and a save name them («Проверка Силы»); the six of D&D in their order. */
export const STAT_OF: readonly string[] = [t('Силы'), t('Ловкости'), t('Телосложения'), t('Интеллекта'), t('Мудрости'), t('Харизмы')];

/** What a row of the sheet that needs no character is called: `stat.N`, `save.N`, `skill.<id>`, `init`; '' for another one. */
export function rowLabel(ref: string): string {
  if (ref === 'init') return t('Инициатива');
  const stat = /^(stat|save)\.([0-5])$/.exec(ref);
  if (stat) return stat[1] === 'stat' ? t`Проверка ${STAT_OF[Number(stat[2])]}` : t`Спасбросок ${STAT_OF[Number(stat[2])]}`;
  return ref.startsWith('skill.') ? SKILLS.find((s) => s.id === ref.slice(6))?.label ?? '' : '';
}

/** Where a roll of such a row was made, as the sheet itself says it (`isAskRow`). */
export function rowFrom(ref: string): RollFrom {
  const [kind, id = ''] = ref.split('.');
  return kind === 'init' ? { kind, ref: '' } : { kind: kind === 'stat' ? 'ability' : kind === 'save' ? 'save' : 'skill', ref: id };
}

/** The level of a character a viewer has (shared/view.ts): 'card' everybody else, 'sheet' its owner, 'gm' the game master. */
export type SheetReader = 'card' | 'sheet' | 'gm';

/** The author of the GM's own private elements (`by`), as `Item.by` names him. */
export const GM_AUTHOR = '';

/**
 * Who reads a block of «О себе» or an element of records (spec «Записи»): 'party' everybody who gets the
 * character; 'gm' its owner and the GM; 'me' its author alone: a player only while they own the sheet — not a later
 * owner, not the GM's page; the GM's own (`by` GM_AUTHOR) the GM alone, never the owner. `owner`: nameKey of the
 * sheet's owner, null when it has none.
 */
export function readsVis(e: Visible, reader: SheetReader, owner: string | null): boolean {
  if (e.vis === 'party') return true;
  if (e.vis === 'gm') return reader !== 'card';
  if (e.by === GM_AUTHOR) return reader === 'gm';
  return reader === 'sheet' && owner !== null && e.by === owner;
}

/**
 * Ruling M10: privacy belongs to the writer. Whether the GM may move an element from its visibility to `to`: on a sheet
 * with an owner only his own private element (any reader he picks) and a narrowing of «партии» to «ведущему» — a
 * «ведущему» or «партии» element keeps no author, so it may be a player's, which he must neither open wider nor take away
 * from its owner; on a sheet nobody owns everything is his.
 */
export function gmVisAllowed(from: Visible, to: Vis, owned: boolean): boolean {
  if (!owned || from.vis === to) return true;
  if (from.vis === 'me') return from.by === GM_AUTHOR;
  return from.vis === 'party' && to === 'gm';
}

/** The visibility an author keeps their items of the inventory under: theirs, or 'me' for a player and 'gm' for the GM (''). */
export function invVis(inv: Records['inventory'], author: string): Vis {
  return Object.hasOwn(inv.vis, author) ? inv.vis[author] : author === '' ? 'gm' : 'me';
}

/** The visibility of one item: its author's for the inventory, but never kept from a GM who read it before it was handed over. */
export function itemVis(inv: Records['inventory'], item: Pick<Item, 'by' | 'gmReads'>): Vis {
  const vis = invVis(inv, item.by);
  return vis === 'me' && item.gmReads === true ? 'gm' : vis;
}

/** Who reads an item of the inventory: readsVis of its visibility, with its author. */
export function readsItem(inv: Records['inventory'], item: Item, reader: SheetReader, owner: string | null): boolean {
  return readsVis(item.by === '' ? { vis: itemVis(inv, item) } : { vis: itemVis(inv, item), by: item.by }, reader, owner);
}

/** The authors of an inventory: whoever keeps a visibility of their own in it, and whoever added one of its items. */
export function inventoryAuthors(inv: Records['inventory']): Set<string> {
  const authors = new Set(Object.keys(inv.vis));
  for (const i of inv.items) authors.add(i.by);
  return authors;
}

/**
 * An inventory as a write leaves it, held to LIMITS.inventoryAuthors, which the file's reader allows: past the limit, the
 * choices of authors who own no item of it go first (they have nothing to apply to; an author who comes back starts from
 * the default), except those `keep` names — the writer and the sheet's owner. null: still past the limit, the write is
 * refused.
 */
export function fitAuthors(inv: Records['inventory'], keep: readonly string[]): Records['inventory'] | null {
  if (inventoryAuthors(inv).size <= LIMITS.inventoryAuthors) return inv;
  const owning = new Set(inv.items.map((i) => i.by));
  const vis: Record<string, Vis> = {};
  for (const [author, v] of Object.entries(inv.vis)) if (owning.has(author) || keep.includes(author)) vis[author] = v;
  const pruned = { vis, items: inv.items };
  return inventoryAuthors(pruned).size <= LIMITS.inventoryAuthors ? pruned : null;
}

/**
 * A sheet without the private parts of anyone but `keep` (nameKeys, GM_AUTHOR for the GM's own): their 'me' blocks,
 * elements and items are dropped, with the choices of their authors.
 */
export function dropPrivate<T extends { bio: BioBlock[]; records: Records }>(c: T, keep: readonly string[]): T {
  const kept = <E extends Visible>(list: E[]) => list.filter((e) => e.vis !== 'me' || (e.by !== undefined && keep.includes(e.by)));
  const inv = c.records.inventory;
  const gone = (author: string) => author !== '' && !keep.includes(author) && invVis(inv, author) === 'me';
  const items = inv.items.filter((i) => !gone(i.by) || itemVis(inv, i) !== 'me');
  const vis: Record<string, Vis> = {};
  for (const [author, v] of Object.entries(inv.vis)) if (!gone(author)) vis[author] = v;
  return {
    ...c,
    bio: kept(c.bio),
    records: {
      people: kept(c.records.people),
      diary: kept(c.records.diary),
      inventory: { vis, items },
      pages: kept(c.records.pages),
    },
  };
}

/**
 * The authors of a sheet read from a file, made whole: an author only where the visibility is 'me'; a 'me' without one
 * belongs to the owner, and on a sheet nobody owns it is the GM's. Writes into `c`, a value the reader just built.
 */
export function settleAuthors(c: { owner: string | null; bio: BioBlock[]; records: Records }, ownerKey: string | null): void {
  const settle = (e: Visible) => {
    if (e.vis !== 'me') delete e.by;
    else if (e.by === undefined) {
      if (ownerKey === null) e.vis = 'gm';
      else e.by = ownerKey;
    }
  };
  [...c.bio, ...c.records.people, ...c.records.diary, ...c.records.pages].forEach(settle);
  // the GM's own items are never private
  if (c.records.inventory.vis[''] === 'me') c.records.inventory.vis[''] = 'gm';
}

/**
 * A player renamed with their characters carried (renameOwner): what they wrote follows the new name. The new sheet value,
 * or null when nothing of it was theirs.
 */
export function rekeyAuthors<T extends { bio: BioBlock[]; records: Records }>(c: T, from: string, to: string): T | null {
  let changed = false;
  const move = <E extends Visible>(list: E[]) => list.map((e) => {
    if (e.vis !== 'me' || e.by !== from) return e;
    changed = true;
    return { ...e, by: to };
  });
  const bio = move(c.bio);
  const people = move(c.records.people);
  const diary = move(c.records.diary);
  const pages = move(c.records.pages);
  const inv = c.records.inventory;
  const items = inv.items.map((i) => {
    if (i.by !== from) return i;
    changed = true;
    return { ...i, by: to };
  });
  const vis: Record<string, Vis> = {};
  for (const [author, v] of Object.entries(inv.vis)) {
    if (author === from) {
      changed = true;
      vis[to] = v;
    } else if (!(author === to && Object.hasOwn(inv.vis, from))) vis[author] = v;
  }
  return changed ? { ...c, bio, records: { people, diary, inventory: { vis, items }, pages } } : null;
}
