// What an item of a character's inventory does for its abilities: it brings one of its own while it is in hand or worn. Pure.

import { nameKey } from './ids.ts';
import type { Character, Id } from './model.ts';
import { itemActive } from './sheet-calc.ts';
import { readsItem } from './sheet.ts';

type Holder = Pick<Character, 'abilities' | 'owner'> & { records?: Character['records'] };

/** The abilities the owner of a character knows: those of the sheet, then those of the items he reads, wherever they lie. */
export function knownAbilities(c: Holder): Id[] {
  const inv = c.records?.inventory;
  if (!inv?.items.some((i) => i.ability !== null)) return c.abilities;
  const owner = c.owner === null ? null : nameKey(c.owner);
  return [...new Set([...c.abilities, ...inv.items.flatMap((i) => (i.ability !== null && readsItem(inv, i, 'sheet', owner) ? [i.ability] : []))])];
}

/** Whether the character can use the ability now: it is on the sheet, or an item its owner reads brings it, in hand or worn. */
export function hasAbility(c: Holder, id: Id): boolean {
  if (c.abilities.includes(id)) return true;
  const inv = c.records?.inventory;
  const owner = c.owner === null ? null : nameKey(c.owner);
  return inv?.items.some((i) => i.ability === id && itemActive(i) && readsItem(inv, i, 'sheet', owner)) === true;
}

/** Whether the sheet or any item of the character names the ability. */
export const usesAbility = (c: { abilities: readonly Id[]; records?: Character['records'] }, id: Id): boolean =>
  c.abilities.includes(id) || c.records?.inventory.items.some((i) => i.ability === id) === true;
