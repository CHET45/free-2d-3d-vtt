// What is worn on the face, in front of the eyes or over the mouth.

import type { PartId } from '../../../../shared/figure.ts';
import type { PartEntry } from './types.ts';

export const FACEWEAR: Readonly<Record<PartId<'facewear'>, PartEntry>> = {
  none: { build() {} },
  glasses: {
    build(pen, c) {
      const r = c.rig.headR;
      const s = c.rig.headScale;
      pen.on('head').paint('dark');
      pen.torus(r * 0.2, r * 0.03).at(-0.36 * r * s[0], 0.05 * r * s[1], 0.99 * r * s[2]).mirror();
      pen.box(r * 0.32, r * 0.04, r * 0.04).at(0, 0.08 * r * s[1], 1.02 * r * s[2]);
    },
  },
  blindfold: {
    build(pen, c) {
      const r = c.rig.headR;
      const s = c.rig.headScale;
      pen.on('head').paint('accent');
      // wide enough to cover the eyes and their pupils
      pen.cylinder(r * 1.1, r * 1.1, r * 0.3).stretch(s[0], 1, s[2]).at(0, 0.05 * r * s[1], 0);
      pen.box(r * 0.3, r * 0.2, r * 0.18).at(0, 0.05 * r * s[1], -1.12 * r * s[2]);
    },
  },
  mask: {
    flags: ['face-covered'],
    build(pen, c) {
      const r = c.rig.headR;
      const s = c.rig.headScale;
      pen.on('head').paint('accent');
      // the pole looks forward and well down, so the upper rim runs just under the eyes
      pen.dome(r * 1.06, 1.0).stretch(s[0], s[1], s[2]).at(0, -0.05 * r, 0).turn(Math.PI - 0.488, 0, 0);
    },
  },
};
