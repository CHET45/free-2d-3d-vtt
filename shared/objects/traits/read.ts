// Reading single behaviours of an object the same way from the record of version 2 (the server, the GM's view) and from a
// player's view (`ObjectPublic.traits`, shared/view.ts `TraitsPublic`). Mechanisms: shared/objects/mech.ts `mechOf`.

import type { Aura, HpTrait, LastingTrait, ObjectStop, SceneObject, Traits } from '../../model.ts';
import type { TraitsPublic } from '../../view.ts';

/** A record or a view: whatever carries behaviours. */
export interface Traited { traits?: Traits | TraitsPublic }

/** Hit points of a record or of the GM's view as numbers: none is 0 of 0, durability 0, not breaking. */
export function hpOf(o: Pick<SceneObject, 'traits'>): { hp: number; hpMax: number; tough: number; shatter: boolean } {
  const h = o.traits.hp;
  return h === undefined ? { hp: 0, hpMax: 0, tough: 0, shatter: false } : { hp: h.cur, hpMax: h.max, tough: h.tough, shatter: h.at0 === 'break' };
}

/** The behaviour «Хиты» for the numbers; undefined when there is neither a maximum nor a durability. */
export function hpTrait(hp: number, hpMax: number, tough: number, shatter: boolean): HpTrait | undefined {
  return hpMax > 0 || tough > 0 ? { cur: hp, max: hpMax, tough, at0: shatter ? 'break' : 'stay' } : undefined;
}

export const stopsOf = (o: Traited): ObjectStop[] | undefined => o.traits?.route?.stops;
export const roundsOf = (o: Traited): LastingTrait | null => o.traits?.lasting ?? null;
export const auraOf = (o: Traited): Aura | null => o.traits?.aura ?? null;
/** The display name of the player whose cast left it; '' for anything else. */
export const byOf = (o: Traited): string => o.traits?.origin?.by ?? '';
