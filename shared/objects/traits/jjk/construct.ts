// «Созидание» (Construction) as the table plays it: a thing of the catalog costs cursed energy by its tier of complexity,
// I simple 1 … V military 5; engines (VI) are the GM's to place. A big thing costs more however simple: `sizeOf` adds 0 to 3 by the area of its largest face, so the price is `priceOf`, never `cost`
// alone, which stays the complexity and names the tier. As a reaction it costs 2 more (the Strategist's
// Quickened Technique in the campaign's version). Things last until broken or dismissed: there is no limit. A thing of
// tier III–V asks for an Intelligence check against its `dc` unless the maker took time and sources instead; every point
// short is a defect, which the GM rolls himself on the table its `defects` names. The catalog is the library items with
// a `cost`. Pure.

import type { RollPart } from '../../../dice.ts';
import { energyCounter } from '../../../cursed-energy.ts';
import type { Ability, Counter, Id, LibraryItem, ObjectMade, ObjectsFile, SceneObject, StepCounter, Vec3 } from '../../../model.ts';
import { CONSTRUCT_ABILITY } from '../../make.ts';
import { bringOut, CONSTRUCT_LIST, listItems, thingOf } from '../../make.ts';
import type { MakeDoes } from '../../make.ts';
import { shapeBounds } from '../../shapes.ts';
import { MADE_COST } from './index.ts';
import { t } from '../../../i18n.ts';

export { CONSTRUCT_ABILITY, CONSTRUCT_LIST, facing, inReach, listItems, RANGE_SLACK_M } from '../../make.ts';
export type { MakeDoes } from '../../make.ts';

/** The price a catalog item may have, in cursed energy. */
export { MADE_COST };
/** The DC a catalog item's check may have. */
export const MADE_DC: readonly [number, number] = [1, 30];
/** «Созидание реакцией: на 2 ПЭ дороже цены предмета» — the campaign's Quickened Technique. */
export const REACTION_EXTRA = 2;
/** Past this many defects the thing is a dud: it looks right and does not work at all. */
export const MAX_DEFECTS = 10;
/** The library group of a catalog item starts so; the picker shows the rest as the kind of thing. */
export const CATALOG_PREFIX = 'Созидание · '; // lang: as is

/** The order the picker shows the kinds of things in; a group the GM names otherwise comes after them. */
export const KINDS: readonly string[] = ['Оружие', 'Защита и укрытия', 'Инструменты', 'Ёмкости', 'Верёвки, лестницы, мосты', 'Транспорт', 'Быт']; // lang: as is

/** One entry of the catalog as a player's page lists it: no body, no hit points, no defect table. */
/**
 * One entry of the catalog as a player's page lists it: no body, no hit points, no defect table. `cost` is the
 * complexity (it names the tier), `extra` what its size adds, `price` the energy it takes: `cost + extra`.
 */
export interface CatalogItem { id: Id; group: string; name: string; note: string; cost: number; tier: string; dc: number | null; size: string; extra: number; price: number }

/** The tier a price falls in: I to V, VI for 6 and more. */
export function tierOf(cost: number): string {
  return ['I', 'II', 'III', 'IV', 'V'][Math.round(cost) - 1] ?? 'VI';
}

/** The kind of thing a group names: what follows the prefix, the whole group otherwise. */
export function kindOf(group: string): string {
  return group.startsWith(CATALOG_PREFIX) ? group.slice(CATALOG_PREFIX.length) : group;
}

/**
 * What «Созидание» does when its ability file says nothing of it: the catalog, the price
 * from the pool of cursed energy (the counter '' stands for `energyCounter`), the check.
 */
export const CONSTRUCT_DOES: MakeDoes = { kind: 'make', from: { list: CONSTRUCT_LIST }, pay: { counter: '' }, check: true };

/** How an ability makes things: its `does` `make`, `take` as `make` from the stash, «Созидание» by its id; null: it does not. */
export function makeOf(ab: Pick<Ability, 'id' | 'does'>): MakeDoes | null {
  const d = ab.does;
  if (d?.kind === 'make') return d;
  if (d?.kind === 'take') return { kind: 'make', from: { stash: true } };
  return ab.id === CONSTRUCT_ABILITY ? CONSTRUCT_DOES : null;
}

/** The library items of the catalog of «Созидание». */
export function catalogItems(items: readonly LibraryItem[]): LibraryItem[] {
  return listItems(items, CONSTRUCT_LIST);
}

const FOOT = 0.3048;
/**
 * The sizes of a thing (big but simple things cost more because they are big), by the area
 * of its largest face — the two longest sides of its box — against squares of the map: the face of a 3-foot cube,
 * which is made for the base price, one 5-foot cell, 10 × 10 feet, more. A long thin thing (a spear,
 * a crowbar) stays small; a wall, a bridge or a boat does not.
 */
export const SIZES: ReadonlyArray<{ name: string; upTo: number; extra: number }> = [
  { name: t('маленький'), upTo: (3 * FOOT) ** 2, extra: 0 },
  { name: t('средний'), upTo: (5 * FOOT) ** 2, extra: 1 },
  { name: t('большой'), upTo: (10 * FOOT) ** 2, extra: 2 },
  { name: t('огромный'), upTo: Infinity, extra: 3 },
];

/** The size of a thing: the area of its largest face, square metres, and its step of SIZES. A zone has no size. */
export function sizeOf(item: Pick<LibraryItem, 'body'>): { face: number; name: string; extra: number } {
  if (item.body.kind !== 'shape') return { face: 0, ...SIZES[0] };
  const shape = item.body.shape;
  const b = shapeBounds(shape);
  const d = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]].map((x) => (Number.isFinite(x) ? x : 0));
  // a model's collision parts may stop below its top: the model is as tall as it is drawn
  if (shape.kind === 'model') d[1] = Math.max(d[1], shape.height);
  d.sort((x, y) => y - x);
  const face = Math.round(d[0] * d[1] * 1000) / 1000;
  const step = SIZES.find((s) => face <= s.upTo) ?? SIZES[SIZES.length - 1];
  return { face, name: step.name, extra: step.extra };
}

/** The energy a thing of the catalog takes: its complexity and what its size adds (without the reaction's extra). */
export function priceOf(item: Pick<LibraryItem, 'body' | 'cost'>): number {
  return (item.cost ?? MADE_COST[0]) + sizeOf(item).extra;
}

/** A list of items as players read it, by default the catalog of «Созидание»; an item without a price costs 0. */
export function catalogOf(items: readonly LibraryItem[], of: string = CONSTRUCT_LIST): CatalogItem[] {
  const list = listItems(items, of).map((i): CatalogItem => {
    const size = sizeOf(i);
    const cost = i.cost ?? 0;
    return { id: i.id, group: kindOf(i.group), name: i.name, note: i.note, cost, tier: tierOf(cost), dc: i.dc ?? null, size: size.name, extra: size.extra, price: cost + size.extra };
  });
  // the kinds of the house catalog first, in KINDS order, then any other group as it comes; the cheapest first in each
  const order = [...KINDS, ...new Set(list.map((i) => i.group).filter((g) => !KINDS.includes(g)))];
  return list.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || a.price - b.price || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** What the limit reads of a record or of a page's view of it. */
export interface MadeLike { id: Id; made?: ObjectMade; wreck: object | null; since: number }

/** The things the character's technique made that still exist whole, oldest first. */
export function madeBy<T extends MadeLike>(objects: readonly T[], char: Id): T[] {
  return objects
    .filter((o) => o.made?.char === char && o.wreck === null)
    .sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export type Quote =
  | { ok: true; price: number; cur: number }
  | { ok: false; why: 'counter' | 'energy'; msg: string };

/** Whether the character may make a thing of price `cost` now: the energy it costs, with the reaction's extra. */
export function quote(o: { cost: number; reaction: boolean; counters: readonly Counter[] }): Quote {
  const energy = energyCounter(o.counters);
  if (energy === null) return { ok: false, why: 'counter', msg: t('на листе нет счётчика «Проклятая энергия»') };
  const price = o.cost + (o.reaction ? REACTION_EXTRA : 0);
  if (price > energy.cur) return { ok: false, why: 'energy', msg: t`не хватает проклятой энергии: нужно ${price}, есть ${energy.cur}` };
  return { ok: true, price, cur: energy.cur };
}

/** The Intelligence check of a thing: its DC, the total and the d20's face; what it left in the thing. */
export interface CheckOutcome { dc: number; total: number; natural: number; defects: number; dud: boolean }

/**
 * Defects of a check (rules.md §3): none on a success or a natural 20; else the points short, and one more on a
 * natural 1 (the GM rolls that one on the dangerous half of the table); past MAX_DEFECTS the thing is a dud.
 */
export function checkOutcome(dc: number, total: number, natural: number): CheckOutcome {
  if (natural === 20 || total >= dc) return { dc, total, natural, defects: 0, dud: false };
  const defects = dc - total + (natural === 1 ? 1 : 0);
  return { dc, total, natural, defects, dud: defects > MAX_DEFECTS };
}

/** The GM's line about a check, for the thing's GM notes and his notice. */
export function checkLine(name: string, o: CheckOutcome, table: string | null): string {
  const roll = t`проверка Интеллекта ${o.total} против Сл ${o.dc}${o.natural === 20 ? t(' (натуральная 20)') : o.natural === 1 ? t(' (натуральная 1)') : ''}`;
  if (o.defects === 0) return t`Созидание «${name}»: ${roll} — без дефектов.`;
  const where = table ? t`, таблица «${table}»` : '';
  if (o.dud) return t`Созидание «${name}»: ${roll} — дефектов ${o.defects}, больше ${MAX_DEFECTS}: муляж, не работает${where}.`;
  const danger = o.natural === 1 ? t(' (один из них — из опасной половины, 11–20)') : '';
  return t`Созидание «${name}»: ${roll} — дефектов ${o.defects}${danger}${where}. Бросает ведущий.`;
}

/** The face of the one d20 a check rolled; null when the formula had none. */
export function d20Face(parts: readonly RollPart[]): number | null {
  for (const p of parts) {
    if (p.kind !== 'dice' || p.sides !== 20) continue;
    const i = p.faces.findIndex((_, k) => p.kept[k] !== false);
    if (i >= 0) return p.faces[i] ?? null;
  }
  return null;
}

/** The record of a thing of the catalog made at `p`: the core's thing with the maker's mark and the price it cost. */
export function madeThing(item: LibraryItem, o: { id: Id; char: Id; by: string; p: Vec3; ry: number; hidden: boolean; now: number }): SceneObject {
  return thingOf(item, o, { 'jjk.made': { char: o.char, cost: priceOf(item) } });
}

/**
 * One journal step: the thing comes and the counter `spent` remembers what it held before, so that Ctrl+Z gives the
 * energy back with the thing. 'limit' past the number of objects of a scene.
 */
export function construct(f: ObjectsFile, thing: SceneObject, spent: StepCounter | null, now: number, label = t`Созидание: «${thing.name}»`): ObjectsFile | 'limit' {
  return bringOut(f, thing, spent, now, label);
}
