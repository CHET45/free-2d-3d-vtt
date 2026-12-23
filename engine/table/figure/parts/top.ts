// Tops: the torso and the arms in the colours of the clothes, with what each garment adds.

import type { PartId } from '../../../../shared/figure.ts';
import type { Pen } from '../pen.ts';
import { arms, chestLocal, torso, torsoDepth } from './body.ts';
import type { PartContext, PartEntry } from './types.ts';

/** A garment that hangs from the waist, as a tapered elliptic tube down to `bottom` metres above the floor. */
function skirt(pen: Pen, c: PartContext, bottom: number, flare: number): void {
  const g = c.rig;
  // above the waist, so that the top of the pelvis does not show between the torso and the hem
  const top = g.waistY + 0.03;
  const rTop = g.hipHalf * 1.08;
  pen.on('root');
  pen.cylinder(rTop, rTop * flare, top - bottom).stretch(1, 1, (g.waist[1] * 1.25) / g.hipHalf).at(0, (top + bottom) / 2, 0);
}

function jacket(pen: Pen, c: PartContext): void {
  const g = c.rig;
  const shoulder = chestLocal(c, g.shoulderY);
  const waist = chestLocal(c, g.waistY);
  const middle = (shoulder + waist) / 2;
  pen.paint('top');
  torso(pen, c, 1.03);
  arms(pen, c, 'top', 'top');
  pen.on('chest').paint('white');
  pen.box(0.07, shoulder - waist, 0.02).at(0, middle, torsoDepth(c, middle, 1.03) - 0.004);
  pen.paint('top', 0.8);
  pen.box(0.05, 0.2, 0.025).at(-0.05, shoulder - 0.1, torsoDepth(c, shoulder - 0.1, 1.03)).turn(0, 0, -0.3).mirror();
}

export const TOP: Readonly<Record<PartId<'top'>, PartEntry>> = {
  tshirt: {
    build(pen, c) {
      pen.paint('top');
      torso(pen, c);
      arms(pen, c, 'top', 'skin');
    },
  },
  uniform: {
    build(pen, c) {
      const g = c.rig;
      const shoulder = chestLocal(c, g.shoulderY);
      pen.paint('top');
      torso(pen, c);
      arms(pen, c, 'top', 'top');
      pen.on('chest');
      pen.cylinder(0.075, 0.08, 0.09).at(0, shoulder + 0.04, 0);
      pen.paint('accent');
      for (const y of [shoulder - 0.1, shoulder - 0.2, shoulder - 0.3]) pen.sphere(0.012).at(0, y, torsoDepth(c, y));
      pen.paint('top');
      skirt(pen, c, g.hipY - 0.06, 1.12);
    },
  },
  jacket: { build: jacket },
  coat: {
    build(pen, c) {
      jacket(pen, c);
      pen.paint('top');
      skirt(pen, c, (c.rig.hipY + 0.07) / 2, 1.35);
    },
  },
  robe: {
    build(pen, c) {
      const g = c.rig;
      pen.paint('top');
      torso(pen, c);
      pen.on('armR');
      pen.rod([0, 0, 0], [0, -g.armLength, 0], g.armR, g.armR * 1.7).mirror();
      skirt(pen, c, 0.08, 1.6);
      pen.on('root').paint('accent');
      pen.cylinder(g.waist[0] * 1.12, g.waist[0] * 1.12, 0.08).stretch(1, 1, g.waist[1] / g.waist[0] * 1.1).at(0, g.waistY, 0);
    },
  },
  armor: {
    build(pen, c) {
      const g = c.rig;
      const shoulder = chestLocal(c, g.shoulderY);
      pen.paint('top');
      torso(pen, c);
      arms(pen, c, 'top', 'top');
      pen.on('chest').paint('metal');
      // a shallow shell on the chest, its open rim inside the torso
      pen.lathe([[0, 1], [0.6, 0.8], [0.95, 0.3], [1, 0]], 12)
        .stretch(g.chest[0] * 0.82, g.chest[1] * 0.6, 0.17)
        .turn(Math.PI / 2, 0, 0)
        .at(0, shoulder - 0.15, g.chest[1] * 0.55);
      pen.on('armR');
      pen.dome(g.armR + 0.04, 1.3).at(0, 0.01, 0).mirror();
      pen.on('root').paint('accent');
      pen.cylinder(g.waist[0] * 1.08, g.waist[0] * 1.08, 0.06).stretch(1, 1, g.waist[1] / g.waist[0] * 1.08).at(0, g.waistY, 0);
    },
  },
};
