// «Картинка»: what a thing looks like from above on a 2D map (`top`, drawn over its footprint in place of the colour of
// its parts) and, when given, the larger picture its card shows (`card`). Both are images of the asset store; public.

import type { ObjectPicture } from '../../model.ts';
import { image, readObject } from '../../validate/common.ts';
import type { TraitDef } from './types.ts';

const copy = (p: ObjectPicture): ObjectPicture => (p.card === undefined ? { top: p.top } : { top: p.top, card: p.card });

export const PICTURE: TraitDef<ObjectPicture> = {
  id: 'picture',
  fits: (body) => body.kind === 'shape',
  read: (v, path, out) => readObject<ObjectPicture>(v, path, out, {
    top: { read: image },
    card: { read: image, optional: true },
  }, 'request'),
  order: { keys: ['top', 'card'], inline: true },
  fresh: copy,
  view: copy,
};
