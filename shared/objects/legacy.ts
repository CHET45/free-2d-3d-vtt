// The readers and setters of single behaviours the server and shared code use where version 1 had fields, and the check for a field of version 1. The old shape itself lives only in the tests' kit
// (shared/objects/v1-kit.ts): no page, request or module speaks it any more.

import type { Mech, MechState, OriginTrait, SceneObject, Traits } from '../model.ts';
import { MECH_TRAITS, traitOfMech } from './mech.ts';
import { V1_FIELDS } from './to-v2.ts';

export { mechOf, withState } from './mech.ts';

/** The record with the old hit point numbers set (a missing one stays). */
export function withHp(o: SceneObject, set: Partial<{ hp: number; hpMax: number; tough: number; shatter: boolean }>): SceneObject {
  const now = hpOf(o);
  const next = { ...now, ...set };
  if (o.traits.hp === undefined && next.hpMax > 0 && set.hp === undefined) next.hp = next.hpMax;
  if (o.traits.hp === undefined && next.hpMax > 0 && set.shatter === undefined) next.shatter = true;
  return withTrait(o, 'hp', hpTrait(next.hp, next.hpMax, next.tough, next.shatter));
}

/** The record with one behaviour set, or taken off with undefined; the same record when nothing changes. */
export function withTrait<K extends string>(o: SceneObject, id: K, v: Traits[K] | undefined): SceneObject {
  if (v === undefined && !Object.hasOwn(o.traits, id)) return o;
  const traits: Traits = { ...o.traits };
  if (v === undefined) delete traits[id];
  else traits[id] = v;
  return { ...o, traits };
}

import { hpOf, hpTrait } from './traits/read.ts';

export { auraOf, hpOf, hpTrait, roundsOf, stopsOf } from './traits/read.ts';
const NO_ORIGIN: OriginTrait = { by: '', ability: null, cast: null };
export const originOf = (o: Pick<SceneObject, 'traits'>): OriginTrait => o.traits.origin ?? NO_ORIGIN;

/** The origin behaviour of `by`, `ability`, `cast`; undefined when all three say nothing. */
export function originTrait(by: string, ability: string | null, cast: OriginTrait['cast']): OriginTrait | undefined {
  return by === '' && ability === null && cast === null ? undefined : { by, ability, cast };
}

/** The record with its mechanism set or taken off (undefined), standing in `state`. */
export function withMech(o: SceneObject, m: Mech | undefined, state?: MechState): SceneObject {
  const traits: Traits = { ...o.traits };
  for (const id of MECH_TRAITS) delete traits[id];
  if (m !== undefined && state !== undefined) {
    const t = traitOfMech(m, state);
    (traits as Record<string, unknown>)[t.id] = t.value;
  }
  return { ...o, traits };
}

/** Whether a raw record still has a field of version 1. */
export function hasV1Fields(raw: Record<string, unknown>): boolean {
  return V1_FIELDS.some((k) => Object.hasOwn(raw, k));
}
