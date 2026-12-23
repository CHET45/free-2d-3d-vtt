// «Управление игроков»: who of the players may do what with the object. Public: a player's page
// shows its buttons by the same rule the server judges with (shared/permissions.ts `mayControlObject`).

import type { ObjectControl, ObjectRight } from '../../model.ts';
import { entityId, listOf, oneOf, readObject, refuse } from '../../validate/common.ts';
import type { Read } from '../../validate/common.ts';
import type { TraitDef } from './types.ts';

/** In the order the GM's card lists them: «двигать», «поворачивать», «пользоваться», «брать в руки», «убирать». */
export const RIGHTS: readonly ObjectRight[] = ['move', 'turn', 'operate', 'carry', 'dismiss'];
export const RIGHT_LABELS: Readonly<Record<ObjectRight, string>> = {
  move: 'двигать', turn: 'поворачивать', operate: 'пользоваться', carry: 'брать в руки', dismiss: 'убирать',
};
/** The most characters one object names. */
export const CONTROL_WHO = 12;

const right = oneOf<ObjectRight>(...RIGHTS);
const who: Read<'party' | string[]> = (v, path, out, got) => {
  if (v === 'party') return 'party';
  if (typeof v === 'string') return refuse(out, path, 'type', 'ожидалось "party" или список персонажей');
  return listOf(entityId, { min: 1, max: CONTROL_WHO, unique: true })(v, path, out, got);
};

const read: Read<ObjectControl> = (v, path, out) => readObject<ObjectControl>(v, path, out, {
  who: { read: who },
  may: { read: listOf(right, { min: 1, max: RIGHTS.length, unique: true }) },
}, 'request');

const copy = (c: ObjectControl): ObjectControl => ({ who: c.who === 'party' ? 'party' : [...c.who], may: [...c.may] });

export const CONTROL: TraitDef<ObjectControl> = {
  id: 'control',
  // a wall or floor of a room is the scene itself
  fits: (body) => body.kind === 'shape' || body.kind === 'zone' || (body.kind === 'piece' && body.frame === undefined),
  read,
  order: { keys: ['who', 'may'], inline: true },
  fresh: copy,
  view: copy,
};
