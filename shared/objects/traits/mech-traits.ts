// «Дверь», «Рычаг», «Состояния»: the mechanisms of the scene, one of the three per object,
// each holding where it stands (`state`). A player gets the shape without a lever's link, and a lock reads closed
// (shared/objects/mech.ts `publicState`); nothing in it older than the moment the object was shown.

import { copyJson } from '../../checkers.ts';
import type { MechState } from '../../model.ts';
import type { OrderSpec } from '../../stable-json.ts';
import { at, warn } from '../../validate/common.ts';
import type { Read } from '../../validate/common.ts';
import { MECH_REQUEST } from '../../validate/object-parts.ts';
import { freshState, MECH_TRAITS, mechOfTrait, publicState, statesOf, traitOfMech } from '../mech.ts';
import type { MechTrait, MechTraitId } from '../mech.ts';
import type { TraitDef } from './types.ts';

export { MECH_TRAITS, mechOf, mechOfTrait, traitOfMech } from '../mech.ts';
export type { MechTrait, MechTraitId } from '../mech.ts';

/**
 * A mechanism read through the reader of the old tagged `Mech`, with its state: absent, it is the first since 0 (`fresh`
 * restamps a new one); one that is not a state of it is the first, with a warning.
 */
function reader(id: MechTraitId): Read<MechTrait> {
  return (v, path, out, got) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return MECH_REQUEST.mech(v, path, out, got) as undefined;
    const { state, cage, ...rest } = v as Record<string, unknown>;
    if (cage !== undefined && (id !== 'door' || cage !== true)) {
      // the old reader refuses the stray key with its own words
      return MECH_REQUEST.mech({ ...rest, kind: id, cage }, path, out, got) as undefined;
    }
    const m = MECH_REQUEST.mech({ ...rest, kind: id === 'door' && cage === true ? 'cage' : id }, path, out, got);
    if (m === undefined) return undefined;
    let st = freshState(m, 0);
    if (state !== undefined) {
      const read = MECH_REQUEST.state(state, at(path, 'state'), [], {});
      const names = statesOf(m);
      if (read === undefined) warn(out, at(path, 'state'), 'invariant', 'состояние заменено первым');
      else if (!names.includes(read.v)) warn(out, at(at(path, 'state'), 'v'), 'invariant', `такого состояния нет: ${read.v}; стоит первое`);
      else st = names.includes(read.from) ? read : { ...read, from: read.v };
    }
    return traitOfMech(m, st).value;
  };
}

/** A player's state: a lock is not seen, and nothing in it is older than the moment the object was shown. */
export function stateView(st: MechState, since: number): MechState {
  const v = publicState(st.v);
  return st.since < since ? { v, from: v, since } : { v, from: publicState(st.from), since: st.since };
}

const STATE_ORDER: OrderSpec = { keys: ['v', 'from', 'since'], inline: true };
const INLINE: OrderSpec = { keys: [], inline: true };

function def(id: MechTraitId, keys: string[], children: Record<string, OrderSpec>): TraitDef<MechTrait> {
  return {
    id,
    // a wall or floor of a room is the scene itself
    fits: (body) => body.kind !== 'piece' || body.frame === undefined,
    excludes: MECH_TRAITS.filter((k) => k !== id),
    read: reader(id),
    order: { keys: [...keys, 'state'], children: { ...children, state: STATE_ORDER } },
    // a new mechanism stands in its first state from `now`
    fresh: (c, now) => {
      const m = mechOfTrait(id, c);
      return traitOfMech(m, freshState(m, now)).value;
    },
    // a lever without its link; a lock reads closed, nothing older than the moment the object was shown
    view: (v, o) => {
      const { link: _link, state, ...rest } = v as MechTrait & { link?: unknown };
      return { ...(copyJson(rest) as object), state: stateView(state, o.since) };
    },
  };
}

export const DOOR = def('door', ['hinge', 'angle', 'cage'], { hinge: INLINE });
export const LEVER = def('lever', ['hinge', 'axis', 'angle', 'link'], { hinge: INLINE, link: { keys: ['target', 'down', 'up'] } });
export const STATES = def('states', ['states', 'ms'], { states: { keys: [], each: { keys: ['id', 'label', 'p', 'ry', 'solid', 'sight'], inline: true } } });
