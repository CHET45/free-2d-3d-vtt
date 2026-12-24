// «Свет»: a thing that lights the scene around it in 3D — a torch, a lamp, a campfire (engine/table/objects/lamps.ts).
// Public: who sees the thing sees its light. In the dark the characters see what it lights (shared/dark.ts): in a 3D
// scene under the fog of war (server/fog.ts) and on a flat map (server/walls.ts).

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
