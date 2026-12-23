// Extras: up to three at once, drawn in catalogue order.

import type { PartId } from '../../../../shared/figure.ts';
import { chestLocal, torsoDepth } from './body.ts';
import type { PartEntry } from './types.ts';

export const EXTRA: Readonly<Record<PartId<'extra'>, PartEntry>> = {
  scarf: {
    build(pen, c) {
      const shoulder = chestLocal(c, c.rig.shoulderY);
      const y = shoulder - 0.12;
      pen.on('chest').paint('accent');
      pen.torus(0.085, 0.04).turn(Math.PI / 2, 0, 0).at(0, shoulder + 0.01, 0);
      pen.box(0.06, 0.26, 0.025).at(-0.05, y, torsoDepth(c, y) + 0.015).turn(0, 0, 0.12).mirror();
    },
  },
  tail: {
    build(pen, c) {
      const back = c.rig.waist[1] * 0.8;
      pen.on('hips').paint('hair');
      pen.tube([[0, 0.05, -back], [0, -0.15, -back - 0.28], [0, -0.32, -back - 0.52], [0, -0.3, -back - 0.8]], 0.07, 0.03);
    },
  },
};
