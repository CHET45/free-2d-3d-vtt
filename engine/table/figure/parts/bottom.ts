// Bottoms: the pelvis and the legs in the colours of the clothes.

import type { PartId } from '../../../../shared/figure.ts';
import { legRods, legX, legs, pelvis } from './body.ts';
import type { PartEntry } from './types.ts';

export const BOTTOM: Readonly<Record<PartId<'bottom'>, PartEntry>> = {
  trousers: {
    build(pen, c) {
      legs(pen, c, 'bottom', 'bottom');
    },
  },
  wide: {
    build(pen, c) {
      const g = c.rig;
      pen.paint('bottom');
      pelvis(pen, c);
      const top = g.hipY;
      const bottom = 0.07;
      pen.on('root');
      pen.cylinder(g.legR * 1.6, g.legR * 1.9, top - bottom).at(-legX(c), (top + bottom) / 2, 0).mirror();
    },
  },
  shorts: {
    build(pen, c) {
      legs(pen, c, 'bottom', 'skin');
    },
  },
  skirt: {
    build(pen, c) {
      const g = c.rig;
      pen.paint('bottom');
      pelvis(pen, c);
      const top = g.hipY + 0.06;
      const bottom = g.hipY * 0.62;
      pen.on('root');
      pen.cylinder(g.hipHalf * 1.05, g.hipHalf * 1.35, top - bottom).stretch(1, 1, (g.waist[1] * 1.3) / g.hipHalf).at(0, (top + bottom) / 2, 0);
      legRods(pen, c, 'skin', 'skin');
    },
  },
};
