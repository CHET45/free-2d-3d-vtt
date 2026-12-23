// «Тайник»: what lies inside a chest, a desk, a body. The GM's text; a player gets it only
// once the GM shows it, and then only the text.

import type { ObjectContainer } from '../../model.ts';
import { exactly, MULTILINE_NOTES, readObject } from '../../validate/common.ts';
import type { TraitDef } from './types.ts';

const copy = (c: ObjectContainer): ObjectContainer => (c.shown ? { inside: c.inside, shown: true } : { inside: c.inside });

export const CONTAINER: TraitDef<ObjectContainer> = {
  id: 'container',
  secret: true,
  // a wall or floor of a room holds nothing
  fits: (body) => body.kind === 'shape' || (body.kind === 'piece' && body.frame === undefined),
  read: (v, path, out) => readObject<ObjectContainer>(v, path, out, {
    inside: { read: MULTILINE_NOTES },
    shown: { read: exactly(true), optional: true },
  }, 'request'),
  order: { keys: ['inside', 'shown'], inline: true },
  fresh: copy,
  view: (c) => (c.shown ? { inside: c.inside } : undefined),
};
