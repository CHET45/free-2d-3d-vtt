// «Переносной»: the thing may be taken in hand, put down and thrown. No settings; public.

import { readObject } from '../../validate/common.ts';
import type { TraitDef } from './types.ts';

type Portable = Record<string, never>;

export const PORTABLE: TraitDef<Portable> = {
  id: 'portable',
  fits: (body) => body.kind === 'shape' || (body.kind === 'piece' && body.frame === undefined),
  read: (v, path, out) => readObject<Portable>(v, path, out, {}, 'request'),
  order: { keys: [], inline: true },
  fresh: () => ({}),
  view: () => ({}),
};
