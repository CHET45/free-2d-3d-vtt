// Headwear, over the hair: what it covers is declared in its flags, and the hair recipes read them.

import type { PartId } from '../../../../shared/figure.ts';
import { chestLocal } from './body.ts';
import type { PartEntry } from './types.ts';

export const HEADWEAR: Readonly<Record<PartId<'headwear'>, PartEntry>> = {
  none: { build() {} },
  cap: {
    flags: ['hair-capped'],
    build(pen, c) {
      const r = c.rig.headR;
      const s = c.rig.headScale;
      pen.on('head').paint('accent');
      pen.dome(r * 1.1, 1.35).stretch(s[0], s[1], s[2]).at(0, r * 0.12, -r * 0.02).turn(-0.12, 0, 0);
      pen.box(r * 0.7, r * 0.05, r * 0.55).at(0, r * 0.42 * s[1], r * 1.05 * s[2]).turn(0.12, 0, 0);
    },
  },
  hood: {
    flags: ['hair-covered'],
    build(pen, c) {
      const r = c.rig.headR;
      const s = c.rig.headScale;
      pen.on('head').paint('top');
      // the opening turns forward, so the face looks out of it
      pen.dome(r * 1.2, 2.4).stretch(s[0], s[1], s[2]).at(0, r * 0.05, -r * 0.12).turn(-1.0, 0, 0);
      pen.on('chest');
      pen.torus(0.1, 0.045).turn(Math.PI / 2, 0, 0).at(0, chestLocal(c, c.rig.shoulderY) + 0.03, -0.01);
    },
  },
  horns: {
    build(pen, c) {
      const r = c.rig.headR;
      const s = c.rig.headScale;
      pen.on('head').paint('white', 0.9);
      // two segments, the outer one bent further up; the horn starts at the surface of the hair, so all of it shows
      const base: [number, number, number] = [-0.75 * r * s[0], 0.72 * r * s[1], 0.12 * r * s[2]];
      const bend = [0.75, 0.25];
      const length = [0.3 * r, 0.35 * r];
      const d1 = [-Math.sin(bend[0]), Math.cos(bend[0])];
      const mid: [number, number, number] = [base[0] + d1[0] * length[0], base[1] + d1[1] * length[0], base[2]];
      const d2 = [-Math.sin(bend[1]), Math.cos(bend[1])];
      pen.cylinder(0.11 * r, 0.16 * r, length[0]).at(base[0] + (d1[0] * length[0]) / 2, base[1] + (d1[1] * length[0]) / 2, base[2]).turn(0, 0, bend[0]).mirror();
      pen.cone(0.11 * r, length[1]).at(mid[0] + (d2[0] * length[1]) / 2, mid[1] + (d2[1] * length[1]) / 2, mid[2]).turn(0, 0, bend[1]).mirror();
    },
  },
};
