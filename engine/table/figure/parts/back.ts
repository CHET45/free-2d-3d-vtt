// What is carried on the back.

import type { PartId } from '../../../../shared/figure.ts';
import { chestLocal } from './body.ts';
import type { PartEntry } from './types.ts';

export const BACK: Readonly<Record<PartId<'back'>, PartEntry>> = {
  none: { build() {} },
  cape: {
    build(pen, c) {
      const g = c.rig;
      const top = g.shoulderY + 0.02;
      const bottom = 0.3;
      pen.on('root').paint('accent');
      // a flat elliptic slab rather than an open shell, so the figure material can stay front-sided
      pen.cylinder(g.shoulderHalf * 0.95, g.shoulderHalf * 1.35, top - bottom)
        .stretch(1, 1, 0.22)
        .turn(0.06, 0, 0)
        .at(0, (top + bottom) / 2, -g.chest[1] - 0.02);
      pen.on('chest');
      pen.box(g.shoulderHalf * 1.7, 0.04, 0.05).at(0, chestLocal(c, g.shoulderY) + 0.01, -g.chest[1] * 0.6);
    },
  },
  backpack: {
    build(pen, c) {
      const g = c.rig;
      const shoulder = chestLocal(c, g.shoulderY);
      const z = -g.chest[1] - 0.07;
      const y = shoulder - 0.24;
      pen.on('chest').paint('dark');
      pen.box(0.26, 0.32, 0.14).at(0, y, z);
      pen.box(0.035, 0.04, g.chest[1] * 2 + 0.03).at(-0.09, shoulder + 0.02, 0).mirror();
      pen.box(0.035, 0.3, 0.02).at(-0.09, shoulder - 0.13, g.chest[1] * 0.95).mirror();
      pen.paint('accent');
      pen.box(0.27, 0.1, 0.15).at(0, y + 0.13, z - 0.005);
    },
  },
};
