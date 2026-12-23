// Faces, drawn on the front of the head; positions follow the stretch of the head shape.

import type { PartId } from '../../../../shared/figure.ts';
import type { Pen } from '../pen.ts';
import type { PartContext, PartEntry } from './types.ts';

/** A point given in head radii on a round head, moved to where it lies on this head. */
function onHead(c: PartContext, x: number, y: number, z: number): [number, number, number] {
  const r = c.rig.headR;
  const s = c.rig.headScale;
  return [x * r * s[0], y * r * s[1], z * r * s[2]];
}

/** The right eye's spot; `.mirror()` gives the left one. */
function eye(pen: Pen, c: PartContext, radius: number, z: number, depth: number): void {
  pen.sphere(radius * c.rig.headR).stretch(1, 1.1, depth).at(...onHead(c, -0.36, 0.05, z)).mirror();
}

export const FACE: Readonly<Record<PartId<'face'>, PartEntry>> = {
  dots: {
    build(pen, c) {
      pen.on('head').paint('dark');
      eye(pen, c, 0.1, 0.93, 0.5);
    },
  },
  calm: {
    build(pen, c) {
      const r = c.rig.headR;
      pen.on('head').paint('dark');
      pen.capsule(0.035 * r, 0.19 * r).stretch(1, 1, 0.5).turn(0, 0, Math.PI / 2).at(...onHead(c, -0.36, 0.02, 0.92)).mirror();
    },
  },
  wide: {
    build(pen, c) {
      pen.on('head').paint('white');
      eye(pen, c, 0.2, 0.86, 0.6);
      pen.paint('dark');
      eye(pen, c, 0.11, 0.97, 0.5);
    },
  },
  none: { build() {} },
  one: {
    build(pen, c) {
      const r = c.rig.headR;
      pen.on('head').paint('white');
      pen.sphere(0.34 * r).stretch(1, 1, 0.6).at(...onHead(c, 0, 0.08, 0.8));
      pen.paint('accent').glow(0.4);
      pen.sphere(0.17 * r).stretch(1, 1, 0.5).at(...onHead(c, 0, 0.08, 0.95));
    },
  },
};
