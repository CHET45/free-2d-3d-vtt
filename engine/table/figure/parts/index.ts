// Every part recipe by slot and id, and the triangle budgets they are held to.

import type { CatalogKey, PartId } from '../../../../shared/figure.ts';
import { BACK } from './back.ts';
import { BOTTOM } from './bottom.ts';
import { EXTRA } from './extra.ts';
import { FACE } from './face.ts';
import { FACEWEAR } from './facewear.ts';
import { HAIR } from './hair.ts';
import { HEAD } from './head.ts';
import { HEADWEAR } from './headwear.ts';
import { HELD } from './held.ts';
import { TOP } from './top.ts';
import type { PartEntry } from './types.ts';

/** A catalogue id without a recipe, or a recipe without an id, does not compile. */
export const PARTS: { readonly [K in Exclude<CatalogKey, 'build'>]: Readonly<Record<PartId<K>, PartEntry>> } = {
  head: HEAD,
  face: FACE,
  hair: HAIR,
  headwear: HEADWEAR,
  facewear: FACEWEAR,
  top: TOP,
  bottom: BOTTOM,
  back: BACK,
  held: HELD,
  extra: EXTRA,
};

/** Triangle budget per slot; a test enforces it for every part. */
export const SLOT_BUDGET = {
  body: 800, head: 300, face: 200, hair: 900, headwear: 500, facewear: 200,
  top: 700, bottom: 500, back: 400, held: 350, extra: 300,
} as const;

export const FIGURE_TRIANGLES_MAX = 6500;
