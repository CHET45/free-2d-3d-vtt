// What the operations on objects (server/object-ops.ts) ask of the JJK pack: the price
// and the texts of «Созидание», the mark of a thing an ability made, the mark «заряжен» a swap looks for, the memory of
// the Core. The core's general way of bringing a thing out (`makeThing`, the request `make`) asks these by name; until
// the server loads the code of a pack they live here. Pure.

import { energyCounter } from '../../../cursed-energy.ts';
import type { Counter, Id, Item, LibraryItem, SceneObject } from '../../../model.ts';
import { originOf, withTrait } from '../../legacy.ts';
import { CONSTRUCT_ABILITY, madeThing, priceOf, REACTION_EXTRA } from './construct.ts';
import type { MakeDoes } from './construct.ts';
import { isCursed } from './read.ts';
import { takenThing } from './stash.ts';
import { t } from '../../../i18n.ts';

export { checkLine, checkOutcome, construct as constructStep, makeOf } from './construct.ts';
export { remembered } from './memo.ts';
export { handAt, stashOf, TAKE_LEAD_MS, takeOut, takesFromStash } from './stash.ts';

type Pay = NonNullable<MakeDoes['pay']>;

/** Whether the ability is «Созидание» by its id. */
export const isConstruct = (abilityId: Id): boolean => abilityId === CONSTRUCT_ABILITY;

/** The refusal of an item not in the list. */
export const notInList = (construct: boolean, list: string): string =>
  construct ? t('такого предмета нет в каталоге Созидания') : t`такого предмета нет в списке «${list}»`;

/** The price of an item before extras: its complexity and size when the make is paid, else 0. */
export const itemPrice = (pay: Pay | undefined, model: LibraryItem): number => (pay === undefined ? 0 : priceOf(model));

/** The counter a paid make takes from: the one it names, '' for the pool of cursed energy. */
export const payCounter = (pay: Pay, counters: readonly Counter[]): Counter | null =>
  pay.counter === '' ? energyCounter(counters) : (counters.find((x) => x.id === pay.counter) ?? null);

/** The refusal when the sheet lacks the counter. */
export const noCounter = (pay: Pay): string =>
  pay.counter === '' ? t('на листе нет счётчика «Проклятая энергия»') : t`на листе нет счётчика «${pay.counter}»`;

/** The refusal when the counter holds too little. */
export const tooLittle = (pay: Pay, counter: Counter, price: number): string =>
  t`не хватает ${pay.counter === '' ? t('проклятой энергии') : `«${counter.name}»`}: нужно ${price}, есть ${counter.cur}`;

/** What a reaction adds to the price. */
export const reactionExtra = (reaction: boolean | undefined): number => (reaction === true ? REACTION_EXTRA : 0);

/** The record of the thing: taken out of the stash item `stored`, or made of the list's `model` and marked its maker's. */
export function broughtThing(
  model: LibraryItem, stored: Item | null, cost: number,
  o: { id: Id; char: Id; by: string; ability: Id; p: SceneObject['p']; ry: number; hidden: boolean; now: number },
): SceneObject {
  if (stored !== null) return takenThing(model, stored, o);
  const thing = madeThing(model, o);
  return { ...thing, traits: { ...thing.traits, origin: { ...originOf(thing), ability: o.ability }, 'jjk.made': { char: o.char, cost } } };
}

/** Nobody's own: without the maker's mark (the core takes the grants off). */
export function unmarked(traits: SceneObject['traits']): SceneObject['traits'] {
  const out = { ...traits };
  delete out['jjk.made'];
  return out;
}

/** The GM's line of a check skipped for time and sources. */
export const noCheckLine = (name: string): string => t`Созидание «${name}»: без броска, временем и источниками — без дефектов.`;

/** The journal label of a make. */
export const makeLabel = (construct: boolean, ability: string, thing: string): string =>
  construct ? t`Созидание: «${thing}»` : `${ability}: «${thing}»`;

// the rule of a charged thing lives in read.ts, which the pages read too
export { castMarks, holdsCursed } from './read.ts';

/** Whether the thing holds the mark «заряжен» already. */
export const charged = (o: Pick<SceneObject, 'traits'>): boolean => isCursed(o);

/** The thing with the mark «заряжен». */
export const withCharge = (o: SceneObject): SceneObject => withTrait(o, 'jjk.cursed', {});
