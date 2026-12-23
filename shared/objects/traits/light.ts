// «Свет»: a thing that lights the scene around it in 3D — a torch, a lamp, a campfire (engine/table/objects/lamps.ts).
// Public: who sees the thing sees its light. It is a look and no rule: what a character sees in the dark is decided elsewhere.

import { LIMITS } from '../../limits.ts';
import type { ObjectLight } from '../../model.ts';
import { decimal, flag, oneOf, readObject } from '../../validate/common.ts';
import type { TraitDef } from './types.ts';

const copy = (l: ObjectLight): ObjectLight => ({ r: l.r, tone: l.tone, on: l.on });

export const LIGHT: TraitDef<ObjectLight> = {
  id: 'light',
  fits: (body) => body.kind === 'shape' || body.kind === 'zone',
  read: (v, path, out) => readObject<ObjectLight>(v, path, out, {
    r: { read: decimal(LIMITS.lightRadius, 1) },
    tone: { read: oneOf('fire', 'lamp', 'pale', 'blue', 'green', 'violet') },
    on: { read: flag },
  }, 'request'),
  order: { keys: ['r', 'tone', 'on'], inline: true },
  fresh: copy,
  view: copy,
};
