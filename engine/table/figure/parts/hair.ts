// Hair. Under a cap ('hair-capped') only what hangs below the cap line is drawn; under a hood or a helmet
// ('hair-covered') nothing is, which the assembly decides.

import type { PartId } from '../../../../shared/figure.ts';
import type { Pen } from '../pen.ts';
import type { PartContext, PartEntry } from './types.ts';

/**
 * How far the crown tilts back. At 0.35 rad the fringe of a 1.9 rad crown runs across the eyes, so
 * the crown tilts further and the fringe sits on the forehead.
 */
const CROWN_TILT = -0.5;

/** The crown of the hair: a dome tilted back, so it sits high on the forehead and low at the back. */
function crown(pen: Pen, c: PartContext, size: number, sweep: number, shade = 1): void {
  if (c.has('hair-capped')) return;
  const r = c.rig.headR;
  const s = c.rig.headScale;
  pen.on('head').paint('hair', shade);
  pen.dome(r * size, sweep).stretch(s[0], s[1], s[2]).at(0, r * 0.1, -r * 0.06).turn(CROWN_TILT, 0, 0);
}

/** Spikes fanned over the crown: each is [azimuth from the back, tilt from straight up], radians. */
const SPIKES: ReadonlyArray<readonly [number, number]> = [
  [0, 0.25], [0.7, 0.55], [-0.7, 0.55], [0, 0.8], [1.3, 0.9], [-1.3, 0.9], [0, 1.25],
];

export const HAIR: Readonly<Record<PartId<'hair'>, PartEntry>> = {
  short: {
    build(pen, c) {
      crown(pen, c, 1.07, 1.9);
    },
  },
  none: { build() {} },
  spiky: {
    build(pen, c) {
      crown(pen, c, 1.07, 1.9);
      // every spike stands above the cap line
      if (c.has('hair-capped')) return;
      const r = c.rig.headR;
      const h = 0.6 * r;
      for (const [azimuth, tilt] of SPIKES) {
        const yaw = Math.PI + azimuth;
        const dir = [Math.sin(yaw) * Math.sin(tilt), Math.cos(tilt), Math.cos(yaw) * Math.sin(tilt)];
        const reach = 0.92 * r + h / 2;
        pen.cone(0.22 * r, h).at(dir[0] * reach, r * 0.08 + dir[1] * reach, -r * 0.06 + dir[2] * reach).turn(tilt, yaw, 0);
      }
    },
  },
  bob: {
    build(pen, c) {
      const r = c.rig.headR;
      crown(pen, c, 1.12, 1.9);
      pen.on('head').paint('hair');
      // the sides and the back fall to the jaw and leave the face open
      pen.sphere(r * 0.55).stretch(0.55, 1.15, 1).at(-r * 0.78, -r * 0.3, -r * 0.12).mirror();
      pen.sphere(r * 0.9).stretch(1.05, 0.75, 0.6).at(0, -r * 0.3, -r * 0.55);
      if (!c.has('hair-capped')) pen.box(r * 1.3, r * 0.28, r * 0.35).at(0, r * 0.62, r * 0.68).turn(0.5, 0, 0);
    },
  },
  long: {
    build(pen, c) {
      const r = c.rig.headR;
      crown(pen, c, 1.07, 1.9);
      pen.on('head').paint('hair');
      pen.capsule(r * 0.55, r * 1.4).stretch(1, 1, 0.45).at(0, -r * 0.95, -r * 0.78).turn(0.12, 0, 0);
    },
  },
  ponytail: {
    build(pen, c) {
      const r = c.rig.headR;
      crown(pen, c, 1.07, 1.9);
      pen.on('head').paint('hair');
      pen.sphere(r * 0.2).at(0, r * 0.35, -r * 1.02);
      pen.tube([[0, r * 0.35, -r * 1.05], [0, -r * 0.3, -r * 1.55], [0, -r * 1.3, -r * 1.35]], r * 0.3, r * 0.08);
    },
  },
  bun: {
    build(pen, c) {
      const r = c.rig.headR;
      crown(pen, c, 1.07, 1.9);
      // the bun sits on the crown, above the cap line
      if (c.has('hair-capped')) return;
      pen.on('head').paint('hair');
      pen.sphere(r * 0.42).at(0, r * 0.55, -r * 0.88);
    },
  },
};
