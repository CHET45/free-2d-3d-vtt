// What a character's technique keeps out of sight (Т.И.'s paintings, any technique that stores things): the items of
// its sheet in the inventory place «в тайнике техники» (`ItemPlace` 'stash'). An item's `thing` names the library item
// whose body stands for it on the table. An ability whose `does` is `take` asks, before its aim, which of them comes
// out; the thing appears in the caster's hand as one journal step, marked with the item (`ObjectMade.item`), so its
// maker's player handles it as a thing of «Созидание» and puts it back. The table never changes the sheet for it: the
// list stays as people keep it («стол ничего не считает»), a page only says how many of an item are out now. Pure.

import type { Ability, Id, Item, ItemPlace, LibraryItem, ObjectsFile, SceneObject, StepCounter, Token } from '../../../model.ts';
import { LIMITS } from '../../../limits.ts';
import type { FrameSource } from '../../../sight/occluders.ts';
import { handPoint } from '../../carry.ts';
import { madeThing } from './construct.ts';
import { originOf } from '../../legacy.ts';
import type { MadeLike } from './construct.ts';
import { record } from '../../rules.ts';
import { giveTo } from '../../throw.ts';

/** The inventory place of the things a technique keeps. */
export const STASH_PLACE: ItemPlace = 'stash';
/** The thing comes out of the hand this long after the cast starts: the painting at the hand opens first, ms. */
export const TAKE_LEAD_MS = 700;

/** One entry of the list a page shows before the aim: the sheet item, its model, how many of it are out now. */
export interface StashEntry { id: Id; name: string; qty: number; note: string; thing: Id | null; out: number }

/** The items the sheet keeps in its technique's store, in the sheet's order. */
export function stashOf(c: { records: { inventory: { items: readonly Item[] } } }): Item[] {
  return c.records.inventory.items.filter((i) => i.where === STASH_PLACE);
}

/** The list for the picker: every stored item, with the things taken out of it that still stand whole on the table. */
export function stashEntries(items: readonly Item[], objects: readonly MadeLike[], char: Id): StashEntry[] {
  return items.filter((i) => i.where === STASH_PLACE).map((i) => ({
    id: i.id, name: i.name, qty: i.qty, note: i.note, thing: i.thing ?? null,
    out: objects.filter((o) => o.made?.char === char && o.made.item === i.id && o.wreck === null).length,
  }));
}

/** Whether a cast of the ability takes a thing out of the caster's stash. */
export function takesFromStash(a: Pick<Ability, 'does'> | undefined): boolean {
  const d = a?.does;
  return d?.kind === 'take' || (d?.kind === 'make' && 'stash' in d.from);
}

/** The record of the thing taken out of `item`: the body of its model, the item's own name and note. */
export function takenThing(
  model: LibraryItem, item: Pick<Item, 'id' | 'name' | 'note'>,
  o: { id: Id; char: Id; by: string; ability: Id; p: SceneObject['p']; ry: number; hidden: boolean; now: number },
): SceneObject {
  const base = madeThing(model, o);
  const traits = { ...base.traits, origin: { ...originOf(base), ability: o.ability }, 'jjk.made': { char: o.char, cost: 0, item: item.id } };
  return { ...base, name: item.name, note: item.note === '' ? model.note : item.note, traits };
}

/** Where a thing given into the hand of the figurine stands while carried; the record starts there before it is seated. */
export const handAt = (t: Pick<Token, 'p' | 'ry' | 'up'>): SceneObject['p'] => handPoint(t).o;

/**
 * One journal step `label`: the thing comes and is seated in the hand of the figurine `token`. 'limit' past the number of
 * objects of a scene; null when the figurine is not there or the hand cannot be found.
 */
export function takeOut(
  f: ObjectsFile, thing: SceneObject, tokens: readonly Token[], token: Id, label: string, now: number, src: FrameSource | null,
  spent: StepCounter | null = null,
): ObjectsFile | 'limit' | null {
  if (f.objects.length + 1 > LIMITS.objects) return 'limit';
  const recorded = record(f, label, [thing.id], now, spent === null ? undefined : { counters: [spent] });
  const r = giveTo({ ...recorded, objects: [...recorded.objects, thing] }, tokens, thing.id, token, now, src);
  return r === 'same' ? null : r;
}
