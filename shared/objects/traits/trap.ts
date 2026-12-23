// «Ловушка»: a plate, a tripwire, a cursed chest. GM only: the GM's page tells him when a
// player's figurine steps on an armed one, with his note; the table decides nothing, the GM disarms it by hand.

import type { ObjectTrap } from '../../model.ts';
import { LIMITS } from '../../limits.ts';
import { flag, readObject, text } from '../../validate/common.ts';
import type { TraitDef } from './types.ts';

export const TRAP: TraitDef<ObjectTrap> = {
  id: 'trap',
  secret: true,
  fits: (body) => body.kind === 'shape' || body.kind === 'zone' || (body.kind === 'piece' && body.frame === undefined),
  read: (v, path, out) => readObject<ObjectTrap>(v, path, out, {
    armed: { read: flag },
    note: { read: text(LIMITS.notes) },
  }, 'request'),
  order: { keys: ['armed', 'note'], inline: true },
  fresh: (t) => ({ armed: t.armed, note: t.note }),
  view: () => undefined,
};
