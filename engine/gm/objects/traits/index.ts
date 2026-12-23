// The registry of the GM's behaviour cards: the card of an object draws a row per
// behaviour it has, «⋯ → Добавить поведение» offers the ones it lacks and may get, «Настроить» has a part per one it
// has, a row of «На сцене» a chip per one that names itself there. A new behaviour is a module here and a line below.

import type { LibraryItem } from '../../../../shared/model.ts';
import type { ObjectsCtx, Subject } from '../card-gm.ts';
import { AURA_CARD } from './aura.ts';
import { DOOR_CARD } from './door.ts';
import { HAND_CARD } from './hand.ts';
import { HP_CARD } from './hp.ts';
import { LASTING_CARD } from './lasting.ts';
import { LIGHT_CARD } from './light.ts';
import { CONTAINER_CARD, CONTROL_CARD, PORTABLE_CARD, TRAP_CARD } from './players.ts';
import { ROUTE_CARD } from './route.ts';
import type { GmTraitCard } from './types.ts';

export type { GmTraitCard } from './types.ts';

export const GM_TRAIT_CARDS: readonly GmTraitCard[] = [
  HP_CARD, DOOR_CARD, ROUTE_CARD, HAND_CARD, CONTROL_CARD, PORTABLE_CARD, CONTAINER_CARD, TRAP_CARD, LIGHT_CARD, AURA_CARD, LASTING_CARD,
].sort((a, b) => a.order - b.order);

/** The behaviours the object has now, in their order. */
export function cardsOf(ctx: ObjectsCtx, s: Subject): GmTraitCard[] {
  return GM_TRAIT_CARDS.filter((c) => c.has(ctx, s));
}

/** «Добавить поведение»: the behaviours it lacks and may get, each with what giving it does. */
export function addable(ctx: ObjectsCtx, s: Subject): { card: GmTraitCard; run: () => void }[] {
  const out: { card: GmTraitCard; run: () => void }[] = [];
  for (const card of GM_TRAIT_CARDS) {
    if (card.add === undefined || card.has(ctx, s)) continue;
    const run = card.add(ctx, s);
    if (run !== null) out.push({ card, run });
  }
  return out;
}

/** Whether «Настроить» has a part for the behaviour: its fields, or a way to take it off. */
export function hasPart(ctx: ObjectsCtx, s: Subject, card: GmTraitCard): boolean {
  return card.form !== undefined || removable(ctx, s, card);
}

export function removable(ctx: ObjectsCtx, s: Subject, card: GmTraitCard): boolean {
  return card.remove !== undefined && (card.canRemove?.(ctx, s) ?? true);
}

export interface TraitChip { text: string; secret: boolean }

/** The chips of a row of «На сцене» that the behaviours give, in their order. */
export function traitChips(ctx: ObjectsCtx, s: Subject): TraitChip[] {
  const out: TraitChip[] = [];
  for (const card of GM_TRAIT_CARDS) {
    const text = card.chip?.(ctx, s) ?? null;
    if (text !== null) out.push({ text, secret: card.secret === true });
  }
  return out;
}

/** The behaviours an object placed from a library item starts with: the marks on its row of «Библиотека». */
export function itemCards(item: LibraryItem): GmTraitCard[] {
  return GM_TRAIT_CARDS.filter((c) => c.gives?.(item) === true);
}
