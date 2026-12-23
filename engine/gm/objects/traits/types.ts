// The GM's card of one behaviour of an object: its row on the object card, its fields in
// «Настроить», how «⋯ → Добавить поведение» gives it and how a row of «На сцене» names it. A behaviour of the old
// fields (hit points, a door, stops, rounds, an aura) reads those fields until the migration moves them into `traits`.

import type { LibraryItem } from '../../../../shared/model.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import type { ObjectsCtx, Subject } from '../card-gm.ts';

export interface GmTraitCard {
  /** The behaviour's id of the plan: `hp`, `door`, `route`, `control`, … */
  id: string;
  /** The heading of its part of «Настроить» and its item of «Добавить поведение». */
  title: string;
  /** Where its row stands on the card and its part in «Настроить»; also the order of «Добавить поведение». */
  order: number;
  /** Whether the object has it now. */
  has(ctx: ObjectsCtx, s: Subject): boolean;
  /** Its block on the card: the state and the buttons; drawn only while the object has it. */
  row?(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl;
  /** Its fields in «Настроить». */
  form?(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl;
  /** «Добавить поведение»: what giving it does; null when the object cannot get it (the body, an untouched piece). */
  add?(ctx: ObjectsCtx, s: Subject): (() => void) | null;
  /** «Убрать поведение» in its part of «Настроить». */
  remove?(ctx: ObjectsCtx, s: Subject): void;
  /** Whether `remove` may take it off this object (a scene piece's door comes from its file); default yes. */
  canRemove?(ctx: ObjectsCtx, s: Subject): boolean;
  /** The chip of a row in «На сцене»: «заперта», «2 из 3 р.», «игрокам: партия». */
  chip?(ctx: ObjectsCtx, s: Subject): string | null;
  /** Its chip is the GM's own knowledge (a stash, a trap) and looks so. */
  secret?: true;
  /** The mark of a library item that gives it (engine/gm/objects/library.ts). */
  badge: string;
  /** Whether an object placed from the library item has it from the start. */
  gives?(item: LibraryItem): boolean;
}
