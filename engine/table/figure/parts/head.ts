// Head shapes. The stretch of each shape is in the rig (HEADS), so that the head frame and the top of the figure
// follow it.

import type { PartId } from '../../../../shared/figure.ts';
import type { Pen } from '../pen.ts';
import type { PartContext, PartEntry } from './types.ts';

function skull(pen: Pen, c: PartContext): void {
  const s = c.rig.headScale;
  pen.on('head').paint('skin');
  pen.sphere(c.rig.headR).stretch(s[0], s[1], s[2]);
}

export const HEAD: Readonly<Record<PartId<'head'>, PartEntry>> = {
  round: { build: skull },
  oval: { build: skull },
  angular: {
    build(pen, c) {
      const r = c.rig.headR;
      skull(pen, c);
      pen.box(0.9 * r, 0.5 * r, 0.8 * r).at(0, -0.52 * r, 0.1 * r);
    },
  },
};
